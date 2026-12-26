import {
  type JocaMemoryDropLeftInput,
  type JocaMemoryFolderSetInput,
  type JocaMemoryFolderSettleInput,
  type JocaMemoryRestoreInput,
  type JocaMemoryScopeInput,
  type JocaMemorySyncReadInput,
  type JocaMemorySyncWriteInput,
  type JocaMemoryUndoInput,
  WS_METHODS,
} from "@t3tools/contracts";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as EventSink from "../../orchestration-v2/EventSink.ts";
import * as ProjectionStore from "../../orchestration-v2/ProjectionStore.ts";
import * as RuntimeLayer from "../../orchestration-v2/runtimeLayer.ts";
import * as JocaMemoria from "../assistente/memoria/JocaMemoria.ts";
import { desfazerDoChat } from "./desfazer.ts";

export const handlers = Effect.gen(function* () {
  const memoria = yield* JocaMemoria.JocaMemoria;
  const servicos = yield* Effect.context<
    | JocaMemoria.JocaMemoria
    | ProjectionStore.ProjectionStoreV2
    | EventSink.EventSinkV2
    | IdAllocator.IdAllocatorV2
  >();
  return {
    [WS_METHODS.jocaMemoryUndo]: (input: JocaMemoryUndoInput) =>
      desfazerDoChat(input).pipe(Effect.provideContext(servicos)),
    [WS_METHODS.jocaMemoryWaiting]: () =>
      memoria.aEspera.pipe(Effect.map((waiting) => ({ waiting }))),
    [WS_METHODS.jocaMemoryHistory]: (input: JocaMemoryScopeInput) => memoria.historico(input.scope),
    [WS_METHODS.jocaMemoryRestore]: (input: JocaMemoryRestoreInput) => memoria.repor(input),
    [WS_METHODS.jocaMemorySyncRead]: (input: JocaMemorySyncReadInput) => memoria.lerCopias(input),
    [WS_METHODS.jocaMemorySyncWrite]: (input: JocaMemorySyncWriteInput) =>
      memoria.receberCopias(input),
    [WS_METHODS.jocaMemoryFolderRead]: () => memoria.lerPasta,
    [WS_METHODS.jocaMemoryFolderSet]: (input: JocaMemoryFolderSetInput) =>
      memoria.ligarPasta(input),
    [WS_METHODS.jocaMemoryFolderSettle]: (input: JocaMemoryFolderSettleInput) =>
      memoria.resolverPasta(input),
    [WS_METHODS.jocaMemoryDropLeft]: (input: JocaMemoryDropLeftInput) =>
      memoria.largarPorJuntar(input),
    [WS_METHODS.jocaMemoryVersionDelete]: (input: JocaMemoryRestoreInput) =>
      memoria.apagarVersao(input),
    [WS_METHODS.jocaMemoryNotSecret]: (input: JocaMemoryRestoreInput) => memoria.naoESegredo(input),
  };
});

// "Undo" writes the chat's line again; the routes have no event sink of their own.
export const services = Layer.merge(RuntimeLayer.layerEventSink, IdAllocator.layer);
