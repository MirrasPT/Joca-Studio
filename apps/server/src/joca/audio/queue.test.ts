import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  EnvironmentId,
  type JocaAudioAction,
  type JocaAudioChanged,
  type JocaAudioEnqueue,
  type JocaAudioTarget,
  ThreadId,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as SqlClient from "effect/sql/SqlClient";

import * as SqlitePersistence from "../../persistence/Sqlite.ts";
import { type AudioStore, makeStore } from "./store.ts";
import { AudioStepError, type AudioSteps, makeWorker } from "./worker.ts";

const chat = (name: string): JocaAudioTarget => ({
  kind: "thread",
  environmentId: EnvironmentId.make("environment-1"),
  threadId: ThreadId.make(name),
});

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

/** The spoken words are the bytes, so a step can tell the audios apart. */
const audio = (n: number, target: JocaAudioTarget, words: string): JocaAudioEnqueue => {
  const data = new TextEncoder().encode(words);
  return {
    jobId: uuid(n),
    target,
    sequence: n,
    source: "dictation",
    intent: "send",
    assetRef: `recording-${n}`,
    encoding: "m4a",
    byteLength: data.byteLength,
    options: {
      speechLanguage: "auto",
      speechTranslateToEnglish: false,
      speechCustomWords: [],
      speechRemoveFillerWords: false,
      speechSilenceFiltering: false,
    },
    cleanup: null,
    offset: 0,
    data: Base64.encode(data),
  };
};

const steps = (delivered: Array<string>, overrides: Partial<AudioSteps> = {}): AudioSteps => ({
  cleansLocally: Effect.succeed(false),
  transcribe: (_recording, bytes) => Effect.succeed({ original: new TextDecoder().decode(bytes) }),
  prepare: (_recording, original) => Effect.succeed(original),
  canDeliver: () => Effect.succeed(true),
  clientGrace: () => 0,
  deliver: (recording, text) =>
    Effect.sync(() => {
      delivered.push(text);
      return { status: "sent", messageId: `message-${recording.jobId}` };
    }),
  ...overrides,
});

const reaches = (store: AudioStore, jobId: string, state: JocaAudioChanged["state"]) =>
  store.updates.pipe(
    Stream.flatMap(({ jobs }) => Stream.fromIterable(jobs)),
    Stream.filter((job) => job.jobId === jobId && job.state === state),
    Stream.runHead,
  );

/** Finished audios leave the first snapshot, so this also looks at what is stored. */
const reachesEnd = (store: AudioStore, jobId: string) =>
  store.updates.pipe(
    Stream.mapEffect(() => store.get(jobId)),
    Stream.filter((job) => job?.status.state === "delivered"),
    Stream.runHead,
  );

/** One life of the server over the same database file; its end is as abrupt as a kill. */
const serverLife = <A, E>(
  database: string,
  makeSteps: AudioSteps,
  body: (
    store: AudioStore,
    worker: Effect.Success<ReturnType<typeof makeWorker>>,
  ) => Effect.Effect<A, E>,
) =>
  Effect.gen(function* () {
    const store = yield* makeStore;
    const scope = yield* Scope.make();
    const worker = yield* makeWorker(store, makeSteps, scope);
    yield* Effect.forkIn(worker.run, scope);
    const result = yield* body(store, worker);
    yield* Scope.close(scope, Exit.void);
    return result;
  }).pipe(Effect.provide(SqlitePersistence.layerFromPath(database)));

const withDatabase = <A, E>(
  body: (database: string) => Effect.Effect<A, E, NodeServices.NodeServices>,
) =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const folder = yield* fileSystem.makeTempDirectoryScoped({ prefix: "joca-audio-" });
    return yield* body(path.join(folder, "state.sqlite"));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

it.live("delivers a chat's audios in the order they were recorded, whatever is ready first", () =>
  withDatabase((database) =>
    Effect.gen(function* () {
      const delivered: Array<string> = [];
      const firstCleaned = yield* Deferred.make<void>();
      yield* serverLife(
        database,
        steps(delivered, {
          prepare: (_recording, original) =>
            original === "first"
              ? Deferred.await(firstCleaned).pipe(Effect.as(original))
              : Effect.succeed(original),
        }),
        (store, { wake }) =>
          Effect.gen(function* () {
            yield* store.enqueue(audio(1, chat("a"), "first"));
            yield* store.enqueue(audio(2, chat("a"), "second"));
            yield* wake;
            yield* reaches(store, uuid(2), "ready");
            assert.deepStrictEqual(delivered, []);
            yield* Deferred.succeed(firstCleaned, undefined);
            yield* reachesEnd(store, uuid(2));
            assert.deepStrictEqual(delivered, ["first", "second"]);
          }),
      );
    }),
  ),
);

it.live("a stuck or failed audio holds back only its own chat, until the person lets go", () =>
  withDatabase((database) =>
    Effect.gen(function* () {
      const delivered: Array<string> = [];
      yield* serverLife(
        database,
        steps(delivered, {
          transcribe: (_recording, bytes) => {
            const original = new TextDecoder().decode(bytes);
            return original === "broken"
              ? Effect.fail(new AudioStepError({ cause: "engine" }))
              : Effect.succeed({ original });
          },
        }),
        (store, { wake }) =>
          Effect.gen(function* () {
            yield* store.enqueue(audio(1, chat("a"), "broken"));
            yield* store.enqueue(audio(2, chat("a"), "behind it"));
            yield* store.enqueue(audio(3, chat("b"), "elsewhere"));
            yield* wake;
            yield* reachesEnd(store, uuid(3));
            yield* reaches(store, uuid(2), "ready");
            assert.deepStrictEqual(delivered, ["elsewhere"]);

            const failed = yield* store.get(uuid(1));
            assert.equal(failed?.status.state, "failed");
            assert.equal(failed?.status.errorCode, "transcription");
            assert.equal((yield* store.read(uuid(1), 0)).next, null);

            yield* store.action({
              jobId: uuid(1),
              action: "skip",
              expectedRevision: failed!.status.revision,
            });
            yield* wake;
            yield* reachesEnd(store, uuid(2));
            assert.deepStrictEqual(delivered, ["elsewhere", "behind it"]);
          }),
      );
    }),
  ),
);

it.live("a server killed at any step finishes every audio when it opens again, once each", () =>
  withDatabase((database) =>
    Effect.gen(function* () {
      const delivered: Array<string> = [];
      const reached = yield* Deferred.make<void>();
      const stuck = Deferred.succeed(reached, undefined).pipe(Effect.andThen(Effect.never));

      yield* serverLife(
        database,
        steps(delivered, { transcribe: () => stuck }),
        (store, { wake }) =>
          Effect.gen(function* () {
            yield* store.enqueue(audio(1, chat("a"), "first"));
            yield* store.enqueue(audio(2, chat("a"), "second"));
            yield* wake;
            yield* Deferred.await(reached);
          }),
      );
      assert.deepStrictEqual(delivered, []);

      // Killed after posting the message, before noting it.
      const posted = yield* Deferred.make<string>();
      const ids: Array<string> = [];
      yield* serverLife(
        database,
        steps(delivered, {
          deliver: (recording) =>
            Effect.sync(() => ids.push(recording.jobId)).pipe(
              Effect.andThen(Deferred.succeed(posted, recording.jobId)),
              Effect.andThen(Effect.never),
            ),
        }),
        () => Deferred.await(posted),
      );

      yield* serverLife(
        database,
        steps(delivered, {
          deliver: (recording, text) =>
            Effect.sync(() => {
              // Same id both times: the chat keeps a single message for it.
              if (!ids.includes(recording.jobId)) ids.push(recording.jobId);
              delivered.push(text);
              return { status: "sent", messageId: recording.jobId };
            }),
        }),
        (store) => reachesEnd(store, uuid(2)),
      );
      assert.deepStrictEqual(ids, [uuid(1), uuid(2)]);
      assert.deepStrictEqual(delivered, ["first", "second"]);

      yield* serverLife(database, steps(delivered), (store) =>
        Effect.gen(function* () {
          assert.deepStrictEqual(yield* store.pending, []);
          // The phone never heard back and sends it again.
          const again = yield* store.enqueue(audio(1, chat("a"), "first"));
          assert.equal(again.state, "delivered");
          assert.deepStrictEqual(yield* store.pending, []);
        }),
      );
    }),
  ),
);

it.live("an upload cut short goes on from what arrived, and starts only when whole", () =>
  withDatabase((database) =>
    Effect.gen(function* () {
      const delivered: Array<string> = [];
      const whole = audio(1, chat("a"), "one two");
      const chunk = (offset: number, words: string): JocaAudioEnqueue => ({
        ...whole,
        offset,
        data: Base64.encode(new TextEncoder().encode(words)),
      });
      yield* serverLife(database, steps(delivered), (store) =>
        Effect.gen(function* () {
          assert.equal((yield* store.enqueue(chunk(0, "one "))).state, "uploading");
        }),
      );
      yield* serverLife(database, steps(delivered), (store, { wake }) =>
        Effect.gen(function* () {
          assert.equal((yield* store.enqueue(chunk(0, "one "))).receivedBytes, 4);
          assert.equal((yield* store.enqueue(chunk(4, "two"))).state, "received");
          yield* wake;
          yield* reachesEnd(store, uuid(1));
        }),
      );
      assert.deepStrictEqual(delivered, ["one two"]);
    }),
  ),
);

it.effect("sends again by itself when the chat's machine gave no answer, after a wait", () =>
  withDatabase((database) =>
    Effect.gen(function* () {
      const posts: Array<number> = [];
      yield* serverLife(
        database,
        steps([], {
          deliver: () =>
            Effect.map(Clock.currentTimeMillis, (at) =>
              posts.push(at) === 1
                ? { status: "waiting", waitingFor: "connection", maybeSent: true }
                : { status: "sent", messageId: "sent" },
            ),
        }),
        (store, { wake }) =>
          Effect.gen(function* () {
            yield* store.enqueue(audio(1, chat("a"), "no answer"));
            yield* wake;
            yield* Effect.raceFirst(
              reachesEnd(store, uuid(1)),
              Effect.forever(TestClock.adjust("5 seconds").pipe(Effect.andThen(wake))),
            );
          }),
      );
      assert.lengthOf(posts, 2);
      assert.isAtLeast(posts[1]! - posts[0]!, 15_000);
    }),
  ),
);

it.effect("goes on by itself after a client that left and a row it can't read", () =>
  withDatabase((database) =>
    Effect.gen(function* () {
      const posts: Array<number> = [];
      yield* serverLife(database, steps([], { clientGrace: () => 20_000 }), (store, { wake }) =>
        Effect.gen(function* () {
          yield* store.enqueue(audio(1, chat("a"), "claimed"));
          yield* store.enqueue(audio(3, chat("c"), "damaged"));
          yield* wake;
          yield* reaches(store, uuid(1), "ready");
          const expectedRevision = (yield* store.get(uuid(1)))!.status.revision;
          yield* store.action({ jobId: uuid(1), action: "claim", expectedRevision });
        }),
      );
      yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`UPDATE joca_audio SET status = '{}' WHERE job_id = ${uuid(3)}`;
      }).pipe(Effect.provide(SqlitePersistence.layerFromPath(database)));

      yield* serverLife(
        database,
        steps([], {
          deliver: (_recording, text) =>
            Effect.map(Clock.currentTimeMillis, (at) => {
              posts.push(at);
              return { status: "sent", messageId: text };
            }),
        }),
        (store, { wake }) =>
          Effect.raceFirst(
            reachesEnd(store, uuid(1)),
            Effect.forever(TestClock.adjust("5 seconds").pipe(Effect.andThen(wake))),
          ),
      );
      assert.lengthOf(posts, 1);
      assert.isAtLeast(posts[0]!, 90_000);
    }),
  ),
);

it.live("what was typed comes back without a transcription, and the recording can stay", () =>
  withDatabase((database) =>
    serverLife(
      database,
      steps([], { transcribe: () => Effect.fail(new AudioStepError({ cause: "engine" })) }),
      (store, { wake }) =>
        Effect.gen(function* () {
          const written = { before: "Olá ", after: "" };
          yield* store.enqueue({ ...audio(1, chat("a"), "broken"), written });
          yield* store.enqueue({ ...audio(2, chat("a"), "broken"), written });
          yield* wake;
          yield* reaches(store, uuid(1), "failed");
          yield* reaches(store, uuid(2), "failed");
          const act = (jobId: string, input: Pick<JocaAudioAction, "action" | "receiptId">) =>
            Effect.flatMap(store.get(jobId), (job) =>
              store.action({ jobId, expectedRevision: job!.status.revision, ...input }),
            );
          assert.equal((yield* store.get(uuid(1)))?.status.hasWritten, true);
          assert.equal((yield* act(uuid(1), { action: "draft" })).state, "draft");
          const kept = yield* act(uuid(1), { action: "keep", receiptId: "phone" });
          assert.include(kept, { state: "failed", receiptId: "phone", skipped: true });
          assert.isUndefined(kept.hasWritten);
          assert.isUndefined((yield* store.get(uuid(1)))?.recording?.written);
          assert.equal((yield* store.read(uuid(1), 0)).next, null);

          const cancelled = yield* act(uuid(2), { action: "cancel", receiptId: "desk" });
          assert.include(cancelled, { state: "cancelled", receiptId: "desk" });
        }),
    ),
  ),
);
