/**
 * Holds a sent message back from the agent until its translation is written into it. The mark is
 * on the message itself, so a restart picks up where the last process stopped.
 */
import {
  CommandId,
  type JocaTranslationProblem,
  MessageId,
  type RunId,
  ThreadId,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";

/** Nobody waits at the composer, but the agent does. */
export const SENT_LIMIT_MS = 20_000;
/** A mark this old with nobody working on it closes with the original. */
const ABANDONED_AFTER_MS = 60_000;

export interface JocaWaitingRequest {
  readonly threadId: ThreadId;
  readonly messageId: MessageId;
  readonly original: string;
  readonly locale: string;
}
export interface JocaSettledRequest {
  readonly text: string;
  readonly problem?: JocaTranslationProblem | undefined;
}
type Translate = (request: JocaWaitingRequest) => Effect.Effect<JocaSettledRequest>;

export class JocaRequestGate extends Context.Service<
  JocaRequestGate,
  {
    /** The translator depends on the orchestrator, so it joins once both exist. */
    readonly connect: (translate: Translate) => Effect.Effect<void>;
    /** Returns once the message no longer waits, however the translation ended. */
    readonly ready: (threadId: ThreadId, messageId: MessageId) => Effect.Effect<void>;
    readonly readyForRun: (threadId: ThreadId, runId: RunId) => Effect.Effect<void>;
    /**
     * Starts early, so a message waiting its turn in the queue is ready when it comes. Called again
     * after an edit, it drops the translation of the old words.
     */
    readonly begin: (
      threadId: ThreadId,
      message: { readonly messageId: MessageId } | { readonly runId: RunId },
    ) => Effect.Effect<void>;
    /**
     * Runs from the end of startup recovery: takes up what the last process left waiting, then
     * closes any mark whose translation is gone.
     */
    readonly watch: Effect.Effect<void>;
    readonly sendAsIs: (threadId: ThreadId, messageId: MessageId) => Effect.Effect<void>;
  }
>()("t3/joca/tradutor/gate/JocaRequestGate") {}

const make = Effect.gen(function* () {
  const threads = yield* ThreadManagement.ThreadManagementService;
  const scope = yield* Effect.scope;
  const translator = yield* Deferred.make<Translate>();
  const sql = yield* SqlClient.SqlClient;
  const random = yield* SecureRandom.SecureRandom;
  interface Job {
    readonly asIs: Deferred.Deferred<void>;
    readonly done: Deferred.Deferred<void>;
    /** What is being translated, and how to say that it is no longer the message. */
    text: string;
    edited: Deferred.Deferred<void>;
  }
  const jobs = new Map<MessageId, Job>();

  const waiting = Effect.fnUntraced(function* (threadId: ThreadId, messageId: MessageId) {
    const message = (yield* threads.getMessagesById(threadId, [messageId])).get(messageId);
    const request = message?.context?.jocaRequest;
    return message && request?.state === "preparing"
      ? { message, locale: request.locale }
      : undefined;
  });

  const settle = Effect.fn("JocaRequestGate.settle")(function* (
    threadId: ThreadId,
    messageId: MessageId,
    job: Job,
    abandoned: boolean,
  ) {
    // An edit made meanwhile changes the words, so they are read again until none wait.
    for (;;) {
      const current = yield* waiting(threadId, messageId);
      if (!current) return;
      const original = current.message.text;
      const { locale } = current;
      const failed: JocaSettledRequest = { text: original, problem: "unavailable" };
      job.text = original;
      job.edited = Deferred.makeUnsafe<void>();
      const translated = Deferred.await(translator).pipe(
        Effect.flatMap((translate) => translate({ threadId, messageId, original, locale })),
        Effect.timeout(SENT_LIMIT_MS),
        Effect.catchCause(() =>
          Effect.logWarning("Joca translation did not arrive, keeping the original").pipe(
            Effect.as(failed),
          ),
        ),
      );
      const settled = abandoned
        ? failed
        : yield* Effect.raceAllFirst([
            translated,
            Deferred.await(job.asIs).pipe(Effect.as<JocaSettledRequest>({ text: original })),
            Deferred.await(job.edited).pipe(Effect.as(null)),
          ]);
      if (settled === null) continue;
      const { text, problem } = settled;
      yield* threads
        .dispatch({
          type: "joca-request.settle",
          // Never reused: the server answers a known id with its old result.
          commandId: CommandId.make(`joca-request:${messageId}:${yield* random.uuidV4()}`),
          threadId,
          messageId,
          original,
          text,
          ...(problem === undefined ? {} : { problem }),
        })
        .pipe(Effect.retry({ times: 2 }));
    }
  });

  const start = Effect.fnUntraced(function* (
    threadId: ThreadId,
    messageId: MessageId,
    abandoned = false,
  ) {
    const running = jobs.get(messageId);
    if (running) return running;
    const job: Job = {
      asIs: Deferred.makeUnsafe<void>(),
      done: Deferred.makeUnsafe<void>(),
      text: "",
      edited: Deferred.makeUnsafe<void>(),
    };
    jobs.set(messageId, job);
    // Its own fiber: stopping the turn must not leave the message marked as waiting.
    yield* settle(threadId, messageId, job, abandoned).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("Joca could not finish preparing a message", cause),
      ),
      Effect.ensuring(
        Effect.suspend(() => {
          jobs.delete(messageId);
          return Deferred.succeed(job.done, undefined);
        }),
      ),
      Effect.forkIn(scope),
    );
    return job;
  });

  const ready = Effect.fn("JocaRequestGate.ready")(
    function* (threadId: ThreadId, messageId: MessageId) {
      if (!(yield* waiting(threadId, messageId))) return;
      yield* Deferred.await((yield* start(threadId, messageId)).done);
    },
    Effect.catch((cause) =>
      Effect.logWarning("Joca could not read a waiting message; the turn goes on", cause),
    ),
  );

  const messagesOfRun = Effect.fnUntraced(function* (threadId: ThreadId, runId: RunId) {
    const { messages } = yield* threads.getThreadRecords(threadId, ["messages"], {
      messageRunIds: [runId],
      messageRoles: ["user"],
    });
    return messages.filter((message) => message.runId === runId);
  });

  const readyForRun = Effect.fn("JocaRequestGate.readyForRun")(
    function* (threadId: ThreadId, runId: RunId) {
      for (const message of yield* messagesOfRun(threadId, runId)) {
        if (message.context?.jocaRequest?.state === "preparing") yield* ready(threadId, message.id);
      }
    },
    Effect.catch((cause) =>
      Effect.logWarning("Joca could not read a waiting message; the turn goes on", cause),
    ),
  );

  const begin = Effect.fn("JocaRequestGate.begin")(
    function* (
      threadId: ThreadId,
      message: { readonly messageId: MessageId } | { readonly runId: RunId },
    ) {
      const messageIds =
        "runId" in message
          ? (yield* messagesOfRun(threadId, message.runId)).map(({ id }) => id)
          : [message.messageId];
      for (const messageId of messageIds) {
        const current = yield* waiting(threadId, messageId);
        const job = jobs.get(messageId);
        if (job && job.text !== current?.message.text)
          yield* Deferred.succeed(job.edited, undefined);
        if (current) yield* start(threadId, messageId);
      }
    },
    Effect.catch((cause) => Effect.logWarning("Joca could not start preparing a message", cause)),
  );

  const abandonedMarks = Effect.fn("JocaRequestGate.sweep")(
    function* (starting: boolean) {
      const rows = yield* sql<{ messageId: string; threadId: string; updatedAt: string }>`
        SELECT m.message_id AS "messageId", m.thread_id AS "threadId", m.updated_at AS "updatedAt"
        FROM orchestration_v2_projection_messages m
        JOIN orchestration_v2_projection_threads t ON t.thread_id = m.thread_id
        WHERE CASE WHEN json_valid(m.payload_json) THEN json_extract(m.payload_json, '$.context.jocaRequest.state') END = 'preparing'
          AND CASE WHEN json_valid(t.payload_json) THEN json_extract(t.payload_json, '$.deletedAt') END IS NULL`;
      const now = yield* Clock.currentTimeMillis;
      for (const row of rows) {
        const messageId = MessageId.make(row.messageId);
        if (jobs.has(messageId)) continue;
        if (!starting && now - Date.parse(row.updatedAt) < ABANDONED_AFTER_MS) continue;
        yield* start(ThreadId.make(row.threadId), messageId, !starting);
      }
    },
    Effect.catch((cause) => Effect.logWarning("Joca could not look for waiting messages", cause)),
  );

  return JocaRequestGate.of({
    connect: Effect.fn("JocaRequestGate.connect")(function* (translate) {
      yield* Deferred.succeed(translator, translate);
    }),
    ready,
    readyForRun,
    begin: Effect.fnUntraced(function* (threadId, message) {
      yield* Effect.forkIn(begin(threadId, message), scope);
    }),
    watch: abandonedMarks(true).pipe(
      Effect.andThen(
        Effect.sleep(ABANDONED_AFTER_MS).pipe(
          Effect.andThen(abandonedMarks(false)),
          Effect.forever,
        ),
      ),
      Effect.forkIn(scope),
      Effect.asVoid,
    ),
    sendAsIs: Effect.fn("JocaRequestGate.sendAsIs")(
      function* (threadId, messageId) {
        if (!(yield* waiting(threadId, messageId))) return;
        const job = yield* start(threadId, messageId);
        yield* Deferred.succeed(job.asIs, undefined);
        yield* Deferred.await(job.done);
      },
      Effect.catch((cause) => Effect.logWarning("Joca could not release a message", cause)),
    ),
  });
});
export const layer = Layer.effect(JocaRequestGate, make);
