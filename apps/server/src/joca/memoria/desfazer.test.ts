import { assert, it } from "@effect/vitest";
import { AssistantId, CommandId, MessageId, ProviderTurnId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Result from "effect/Result";
import * as Stream from "effect/Stream";

import type * as McpToolkitSupport from "../../../testkit/McpToolkitSupport.ts";
import * as EffectWorker from "../../orchestration-v2/EffectWorker.ts";
import * as EventSink from "../../orchestration-v2/EventSink.ts";
import * as ProjectionStore from "../../orchestration-v2/ProjectionStore.ts";
import * as ThreadManagementService from "../../orchestration-v2/ThreadManagementService.ts";
import * as JocaMemoria from "../assistente/memoria/JocaMemoria.ts";
import * as JocaMemoriaRevisao from "../assistente/memoria/JocaMemoriaRevisao.ts";
import { bancada } from "../assistentes/bancada.testkit.ts";
import * as JocaGestao from "../assistentes/gestao.ts";
import { desfazerDoChat } from "./desfazer.ts";

it.live(
  "after a run the chat says what was saved, and undoing it is marked for every device",
  () => {
    const turns: Array<McpToolkitSupport.ScriptedStartedTurn> = [];
    return Effect.gen(function* () {
      const memoria = yield* JocaMemoria.JocaMemoria;
      const threads = yield* ThreadManagementService.ThreadManagementService;
      const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const eventSink = yield* EventSink.EventSinkV2;
      const { mainThreadId } = yield* (yield* JocaGestao.JocaAssistentesGestao).criar({
        requestId: AssistantId.make("0d9c1a52-8f0e-4b6e-9d53-5b1f6f0a7c11"),
        name: "Bia",
        instructions: "",
      });
      const threadId = mainThreadId!;
      yield* (yield* JocaMemoriaRevisao.make).start();
      const afterSequence = yield* eventSink.latestSequence();
      const eventos = eventSink.stream({ afterSequence }).pipe(Stream.map(({ event }) => event));
      yield* threads.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make("envia"),
        threadId,
        messageId: MessageId.make("mensagem"),
        text: "Gosto de café",
        attachments: [],
        dispatchMode: { type: "start_immediately" },
        createdBy: "user",
        creationSource: "web",
      });
      yield* worker.drain();
      yield* memoria.aplicar({
        scope: { type: "global" },
        operations: [{ action: "add", content: "Gosta de café" }],
        origem: "agent",
        threadId,
      });
      const { turn, events } = turns[0]!;
      yield* Queue.offer(events, {
        type: "turn.terminal",
        driver: turn.providerThread.driver,
        providerThreadId: turn.providerThread.id,
        providerTurnId: ProviderTurnId.make(`provider-turn:${turn.attemptId}`),
        runOrdinal: turn.runOrdinal,
        status: "completed",
        failure: null,
        threadDisposition: "reusable",
      });
      // The run ends once the worker has done what follows the turn.
      yield* eventos.pipe(
        Stream.filter(
          (event) =>
            event.type === "run.updated" &&
            event.payload.id === turn.runId &&
            !["queued", "starting", "running"].includes(event.payload.status),
        ),
        Stream.take(1),
        Stream.runDrain,
      );
      yield* worker.drain();
      const item = yield* eventos.pipe(
        Stream.filterMap((event) =>
          event.type === "turn-item.updated" && event.payload.type === "system_notice"
            ? Result.succeed(event.payload)
            : Result.failVoid,
        ),
        Stream.runHead,
        Effect.map(Option.getOrThrow),
      );
      assert.equal(item.message, "Na memória: guardei «Gosta de café».");
      assert.equal(item.jocaMemory?.undone, false);

      yield* desfazerDoChat({ threadId, itemId: item.id });
      const { files } = yield* memoria.lerAmbito({ type: "global" });
      assert.deepEqual(files[0]!.entries, []);
      const depois = yield* projections.getTurnItem({ threadId, itemId: item.id });
      assert.isTrue(depois?.type === "system_notice" && depois.jocaMemory?.undone);
      // Another device that still shows the button changes nothing the person wrote since.
      yield* memoria.aplicar({
        scope: { type: "global" },
        operations: [{ action: "add", content: "Gosta de café" }],
        origem: "owner",
      });
      yield* desfazerDoChat({ threadId, itemId: item.id });
      const { files: fim } = yield* memoria.lerAmbito({ type: "global" });
      assert.equal(fim[0]!.entries.length, 1);
    }).pipe(
      Effect.scoped,
      Effect.provide(
        Layer.mergeAll(JocaGestao.layer, JocaMemoria.layer).pipe(
          Layer.provideMerge(bancada({ turns })),
        ),
      ),
    );
  },
);
