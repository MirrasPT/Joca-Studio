import { assert, it } from "@effect/vitest";
import {
  CommandId,
  GuestMessageId,
  GuestShareId,
  MessageId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as Layer from "effect/Layer";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";

import { GuestSharingAvailable } from "../guest/guestSharing.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import { CodexProviderCapabilities } from "./Adapters/CodexAdapterSupport.ts";
import * as EffectOutbox from "./EffectOutbox.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import * as ProviderReplayHarness from "../../testkit/ProviderReplayHarness.ts";

const instanceId = ProviderInstanceId.make("codex");
const adapter = {
  instanceId,
  driver: ProviderDriverKind.make("codex"),
  getCapabilities: () => Effect.succeed(CodexProviderCapabilities),
  planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" as const }),
  openSession: () => Effect.die("No provider process needed for guest shares"),
} as ProviderAdapter.ProviderAdapter["Service"];
const layerDatabase = SqlitePersistence.layerMemory;
const makeLayer = (database: typeof layerDatabase) =>
  Layer.mergeAll(
    database,
    ProjectionStore.layer.pipe(Layer.provide(NodeCrypto.layerDigest), Layer.provide(database)),
    EffectOutbox.layer.pipe(Layer.provide(database)),
    ProviderReplayHarness.layerWithRegistry(
      { name: "guest-share" },
      ProviderAdapterRegistry.layerFromAdapters([adapter]),
      { databaseLayer: database, runEffectWorker: false },
    ),
  );
// The dormant code is tested with sharing on; the server never provides it.
const sharingOn = Layer.succeed(GuestSharingAvailable, true);
const layerTest = makeLayer(layerDatabase).pipe(Layer.provide(sharingOn));

const threadId = ThreadId.make("thread:guest-share");
const shareId = GuestShareId.make("share:one");
const guestMessageId = GuestMessageId.make("guest-message:one");

const setup = Effect.gen(function* () {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  yield* orchestrator.dispatch({
    type: "thread.create",
    commandId: CommandId.make("create-guest-share"),
    threadId,
    projectId: ProjectId.make("project:guest-share"),
    title: "Review me",
    modelSelection: { instanceId, model: "gpt-5.1-codex" },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    createdBy: "user",
    creationSource: "web",
  });
  yield* orchestrator.dispatch({
    type: "thread.guest-share.open",
    commandId: CommandId.make("open-guest-share"),
    threadId,
    shareId,
    host: "env.t3.test",
    expiresAt: DateTime.formatIso(DateTime.add(yield* DateTime.now, { hours: 24 })),
  });
  return orchestrator;
});

const sendGuestMessage = (orchestrator: Orchestrator.OrchestratorV2["Service"], id: string) =>
  orchestrator.dispatch({
    type: "message.dispatch",
    commandId: CommandId.make(id),
    threadId,
    messageId: MessageId.make(id),
    guestMessageId,
    text: "ignored: the server sends the guest's own text",
    attachments: [],
    dispatchMode: { type: "defer_start" },
    createdBy: "user",
    creationSource: "web",
  });

it.effect("redeems a guest link once and sends each guest message once, with its turn", () =>
  Effect.gen(function* () {
    const orchestrator = yield* setup;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const redeem = (id: string) =>
      orchestrator.dispatch({
        type: "thread.guest-share.redeem",
        commandId: CommandId.make(id),
        threadId,
        shareId,
        guestName: "Sam",
      });
    yield* redeem("redeem-1");
    assert.isTrue(Exit.isFailure(yield* Effect.exit(redeem("redeem-2"))));

    yield* orchestrator.dispatch({
      type: "thread.guest-message.submit",
      commandId: CommandId.make("submit-1"),
      threadId,
      shareId,
      guestMessageId,
      text: "Why not keep the old cache?",
    });
    assert.equal((yield* projections.getThreadShell(threadId))?.pendingGuestMessageCount, 1);

    const now = yield* DateTime.now;
    const replacement = orchestrator.dispatch({
      type: "thread.guest-share.open",
      commandId: CommandId.make("replace-pending-share"),
      threadId,
      shareId: GuestShareId.make("share:replacement"),
      host: "env.t3.test",
      expiresAt: DateTime.formatIso(DateTime.add(now, { hours: 24 })),
    });
    assert.isTrue(Exit.isFailure(yield* Effect.exit(replacement)));
    assert.equal((yield* projections.getThread(threadId)).guestShare?.id, shareId);
    assert.equal((yield* projections.getThreadShell(threadId))?.pendingGuestMessageCount, 1);

    yield* sendGuestMessage(orchestrator, "send-1");
    const projection = yield* projections.getThreadProjection(threadId);
    assert.deepEqual(
      projection.thread.guestShare?.messages.map((message) => message.status),
      ["sent"],
    );
    const sent = projection.messages.find((message) => message.id === MessageId.make("send-1"));
    assert.equal(
      sent?.text,
      "Message from guest Sam, sent by the owner:\n\nWhy not keep the old cache?",
    );
    assert.deepEqual(sent?.context?.guest, {
      guestMessageId,
      name: "Sam",
      text: "Why not keep the old cache?",
      shareId,
    });
    assert.lengthOf(projection.runs, 1);
    assert.equal((yield* projections.getThreadShell(threadId))?.pendingGuestMessageCount, 0);

    // A second owner device clicking Send must not start another turn.
    assert.isTrue(Exit.isFailure(yield* Effect.exit(sendGuestMessage(orchestrator, "send-2"))));
    assert.lengthOf((yield* projections.getThreadProjection(threadId)).runs, 1);
  }).pipe(Effect.provide(layerTest)),
);

it.effect("rejects guest messages until the link is redeemed and after archive", () =>
  Effect.gen(function* () {
    const orchestrator = yield* setup;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const submit = orchestrator.dispatch({
      type: "thread.guest-message.submit",
      commandId: CommandId.make("submit-early"),
      threadId,
      shareId,
      guestMessageId,
      text: "Hello",
    });
    assert.isTrue(Exit.isFailure(yield* Effect.exit(submit)));

    yield* orchestrator.dispatch({
      type: "thread.archive",
      commandId: CommandId.make("archive-guest-share"),
      threadId,
    });
    assert.isNull((yield* projections.getThread(threadId)).guestShare ?? null);
  }).pipe(Effect.provide(layerTest)),
);

it.effect("brings a settled thread back when its guest sends a request", () =>
  Effect.gen(function* () {
    const orchestrator = yield* setup;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    yield* orchestrator.dispatch({
      type: "thread.guest-share.redeem",
      commandId: CommandId.make("redeem"),
      threadId,
      shareId,
      guestName: "Sam",
    });
    yield* orchestrator.dispatch({
      type: "thread.settle",
      commandId: CommandId.make("settle"),
      threadId,
    });
    assert.equal(
      (yield* projections.getThreadProjection(threadId)).thread.settledOverride,
      "settled",
    );
    yield* orchestrator.dispatch({
      type: "thread.guest-message.submit",
      commandId: CommandId.make("submit"),
      threadId,
      shareId,
      guestMessageId,
      text: "Why?",
    });
    const { thread } = yield* projections.getThreadProjection(threadId);
    assert.isNull(thread.settledOverride);
    assert.isNull(thread.settledAt);
  }).pipe(Effect.provide(layerTest)),
);

it.effect.each([true, false])(
  "leaves a stored share inert once sharing is off (on: %s)",
  (sharing) =>
    Effect.gen(function* () {
      // One database, seeded with sharing on and then reopened as the app would be.
      const database: typeof layerDatabase = Layer.succeedContext(
        yield* Layer.build(layerDatabase),
      );
      const ownerRun = MessageId.make("owner-turn");
      const queuedId = MessageId.make("guest-queued");
      const waiting = GuestMessageId.make("guest-message:waiting");

      yield* Effect.gen(function* () {
        const orchestrator = yield* setup;
        yield* orchestrator.dispatch({
          type: "thread.guest-share.redeem",
          commandId: CommandId.make("redeem"),
          threadId,
          shareId,
          guestName: "Sam",
        });
        const submit = (id: GuestMessageId) =>
          orchestrator.dispatch({
            type: "thread.guest-message.submit",
            commandId: CommandId.make(`submit:${id}`),
            threadId,
            shareId,
            guestMessageId: id,
            text: "Why?",
          });
        yield* orchestrator.dispatch({
          type: "message.dispatch",
          commandId: CommandId.make(ownerRun),
          threadId,
          messageId: ownerRun,
          text: "Carry on",
          attachments: [],
          dispatchMode: { type: "defer_start" },
          createdBy: "user",
          creationSource: "web",
        });
        yield* submit(guestMessageId);
        yield* orchestrator.dispatch({
          type: "message.dispatch",
          commandId: CommandId.make(queuedId),
          threadId,
          messageId: queuedId,
          guestMessageId,
          text: "ignored",
          attachments: [],
          dispatchMode: { type: "queue_after_active" },
          createdBy: "user",
          creationSource: "web",
        });
        yield* submit(waiting);
      }).pipe(Effect.provide(makeLayer(database).pipe(Layer.provide(sharingOn)), { local: true }));

      yield* Effect.gen(function* () {
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const projections = yield* ProjectionStore.ProjectionStoreV2;
        const runOf = (messageId: MessageId) =>
          Effect.map(projections.getThreadProjection(threadId), (projection) => {
            return projection.runs.find((run) => run.userMessageId === messageId)!;
          });
        assert.equal((yield* runOf(queuedId)).status, "queued");
        assert.equal(
          (yield* projections.getThreadShell(threadId))?.pendingGuestMessageCount,
          sharing ? 1 : 0,
        );

        yield* orchestrator.dispatch({
          type: "run.interrupt",
          commandId: CommandId.make("stop-owner-run"),
          threadId,
          runId: (yield* runOf(ownerRun)).id,
        });
        const sendNow = yield* Effect.exit(
          orchestrator.dispatch({
            type: "queued-run.start",
            commandId: CommandId.make("send-queued-now"),
            threadId,
            runId: (yield* runOf(queuedId)).id,
          }),
        );
        if (sharing) {
          assert.notEqual((yield* runOf(queuedId)).status, "queued");
          return;
        }
        assert.isTrue(Exit.isFailure(sendNow));
        yield* orchestrator.dispatch({
          type: "queue.resume",
          commandId: CommandId.make("resume-queue"),
          threadId,
        });
        const held = yield* runOf(queuedId);
        assert.equal(held.status, "queued");
        assert.isTrue(held.queueHeld);
        // The guest's message stays held on its own: it does not hold what others send.
        const sendAs = (
          id: string,
          creationSource: "web" | "mcp",
          mode: "defer_start" | "queue_after_active",
        ) =>
          orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make(id),
            threadId,
            messageId: MessageId.make(id),
            text: "Go on",
            attachments: [],
            dispatchMode: { type: mode },
            createdBy: creationSource === "web" ? "user" : "agent",
            creationSource,
          });
        yield* sendAs("owner-again", "web", "defer_start");
        yield* sendAs("agent-follow-up", "mcp", "queue_after_active");
        const followUp = yield* runOf(MessageId.make("agent-follow-up"));
        assert.equal(followUp.status, "queued");
        assert.notEqual(followUp.queueHeld, true);
        yield* sendAs("owner-follow-up", "web", "queue_after_active");
        assert.notEqual((yield* runOf(MessageId.make("owner-follow-up"))).queueHeld, true);
        assert.isTrue((yield* runOf(queuedId)).queueHeld);
        // What was waiting for the owner cannot be sent, and nothing more gets in.
        const send = orchestrator.dispatch({
          type: "message.dispatch",
          commandId: CommandId.make("send-waiting"),
          threadId,
          messageId: MessageId.make("send-waiting"),
          guestMessageId: waiting,
          text: "ignored",
          attachments: [],
          dispatchMode: { type: "defer_start" },
          createdBy: "user",
          creationSource: "web",
        });
        assert.isTrue(Exit.isFailure(yield* Effect.exit(send)));
        yield* orchestrator.dispatch({
          type: "thread.guest-share.close",
          commandId: CommandId.make("revoke"),
          threadId,
        });
        assert.isNull((yield* projections.getThread(threadId)).guestShare ?? null);
      }).pipe(
        Effect.provide(makeLayer(database).pipe(Layer.provide(sharing ? sharingOn : Layer.empty)), {
          local: true,
        }),
      );
    }).pipe(Effect.scoped),
);
