// Joca Studio — «Continuar com outro modelo» no servidor: a mensagem que o limite travou chega ao outro
// uma só vez, o chat fica com as mesmas permissões e a retoma marcada já não dispara.
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { CommandId, MessageId, ProjectId, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import * as Stream from "effect/Stream";

import * as CommandReceiptStore from "../../orchestration-v2/CommandReceiptStore.ts";
import * as EventSink from "../../orchestration-v2/EventSink.ts";
import * as EventStore from "../../orchestration-v2/EventStore.ts";
import * as Orchestrator from "../../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../../orchestration-v2/ProjectionStore.ts";
import * as ProviderAdapterRegistry from "../../orchestration-v2/ProviderAdapterRegistry.ts";
import { limitRecoveryCommand } from "../../orchestration-v2/usageLimitRecovery.ts";
import * as SqlitePersistence from "../../persistence/Sqlite.ts";
import * as ServerSettings from "../../serverSettings.ts";
import {
  type CapturedTurn,
  makeCapturingCodexAdapter,
} from "../../../testkit/CapturingCodexAdapter.ts";
import * as ProviderReplayHarness from "../../../testkit/ProviderReplayHarness.ts";

const spent = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" };
const other = { instanceId: ProviderInstanceId.make("codex-work"), model: "gpt-5.4" };

const layerMachine = (
  first: Ref.Ref<ReadonlyArray<CapturedTurn>>,
  second: Ref.Ref<ReadonlyArray<CapturedTurn>>,
  promptDropped: boolean,
) => {
  const layerDatabase = SqlitePersistence.layerMemory;
  const layerStores = Layer.mergeAll(
    layerDatabase,
    EventStore.layer.pipe(Layer.provideMerge(layerDatabase)),
    ProjectionStore.layer.pipe(Layer.provideMerge(layerDatabase)),
  );
  const layerOrchestrator = ProviderReplayHarness.layerWithRegistry(
    {
      name: "joca-limite",
      runtimePolicyOverride: {
        cwd: process.cwd(),
        approvalPolicy: "never",
        sandboxPolicy: { type: "readOnly", access: { type: "fullAccess" }, networkAccess: false },
      },
    },
    ProviderAdapterRegistry.layerFromAdapters([
      makeCapturingCodexAdapter(first, {
        response: "I had started.",
        modelSelection: spent,
        promptDropped,
        failure: {
          class: "usage_limit",
          message: "Plan limit reached.",
          code: "usageLimitExceeded",
          retryable: null,
          resetAt: "2099-01-01T00:00:00.000Z",
        },
      }),
      makeCapturingCodexAdapter(second, {
        response: "Done.",
        modelSelection: other,
        instanceId: "codex-work",
      }),
    ]),
    { databaseLayer: layerDatabase },
  );
  return Layer.mergeAll(layerOrchestrator, ServerSettings.layerTest()).pipe(
    Layer.provideMerge(CommandReceiptStore.layer.pipe(Layer.provide(layerDatabase))),
    Layer.provideMerge(EventSink.layer.pipe(Layer.provide(layerStores))),
    Layer.provideMerge(layerStores),
    Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  );
};

const threadId = ThreadId.make("thread:limited");

/** The thread's run with this ordinal, once it has ended. */
const ended = (ordinal: number) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    return yield* orchestrator.streamStoredEventsFrom({ threadId }).pipe(
      Stream.filterMap(({ event }) =>
        event.type === "run.updated" &&
        event.payload.ordinal === ordinal &&
        (event.payload.status === "completed" || event.payload.status === "failed")
          ? Result.succeed(event.payload)
          : Result.failVoid,
      ),
      Stream.runHead,
      Effect.map(Option.getOrThrow),
    );
  });

it.live.each([
  { when: "the first had read the message", promptDropped: false },
  { when: "the first turned the message away", promptDropped: true },
])("goes on with another account after $when: it arrives once, same limits", ({ promptDropped }) =>
  Effect.gen(function* () {
    const first = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
    const second = yield* Ref.make<ReadonlyArray<CapturedTurn>>([]);
    yield* Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      yield* orchestrator.dispatch({
        type: "thread.create",
        commandId: CommandId.make("create"),
        threadId,
        projectId: ProjectId.make("project:shop"),
        title: "Shop",
        modelSelection: spent,
        runtimeMode: "approval-required",
        interactionMode: "default",
        branch: null,
        worktreePath: null,
        createdBy: "user",
        creationSource: "web",
      });
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make("ask"),
        threadId,
        messageId: MessageId.make("ask"),
        text: "Fix the pay button.",
        attachments: [],
        dispatchMode: { type: "start_immediately" },
        createdBy: "user",
        creationSource: "web",
      });
      const stopped = yield* ended(1);
      assert.strictEqual(stopped.status, "failed");
      // The person had asked to be resumed when the limit resets.
      yield* orchestrator.dispatch({
        type: "thread.metadata.update",
        commandId: CommandId.make("arm"),
        threadId,
        limitRecovery: {
          runId: stopped.id,
          resetAt: "2099-01-01T00:00:00.000Z",
          autoResume: true,
          snooze: false,
        },
      });
      const armed = (yield* orchestrator.getShellSnapshot()).threads.find(
        (thread) => thread.id === threadId,
      )!;
      const later = limitRecoveryCommand(
        armed,
        true,
        DateTime.toEpochMillis(DateTime.makeUnsafe("2099-01-01T00:01:00.000Z")),
      )!;

      yield* orchestrator.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make("go-on"),
        threadId,
        messageId: MessageId.make("go-on"),
        manualContinuationOfRunId: stopped.id,
        modelSelection: other,
        text: "Continue where you left off.",
        attachments: [],
        dispatchMode: { type: "start_immediately" },
        createdBy: "user",
        creationSource: "web",
      });
      assert.strictEqual((yield* ended(2)).status, "completed");
      // The scheduled retry comes due after: it starts nothing.
      yield* orchestrator.dispatch(later);

      const after = yield* orchestrator.getThreadProjection(threadId);
      assert.strictEqual(after.runs.length, 2);
      assert.strictEqual(after.thread.providerInstanceId, other.instanceId);
      assert.strictEqual(after.thread.runtimeMode, "approval-required");
      assert.strictEqual(after.thread.interactionMode, "default");
    }).pipe(Effect.provide(layerMachine(first, second, promptDropped)), Effect.scoped);

    assert.lengthOf(yield* Ref.get(first), 1);
    const received = yield* Ref.get(second);
    assert.lengthOf(received, 1);
    // Once: inside the history the new account is given, or as the message itself.
    assert.strictEqual(received[0]!.text.split("Fix the pay button.").length - 1, 1);
  }),
);
