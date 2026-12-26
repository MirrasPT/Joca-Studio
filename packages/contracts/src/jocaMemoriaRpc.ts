import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";

import { EnvironmentAuthorizationError } from "./auth.ts";
import {
  JocaMemoryDropLeftInput,
  JocaMemoryError,
  JocaMemoryFolderResult,
  JocaMemoryFolderSetInput,
  JocaMemoryFolderSettleInput,
  JocaMemoryHistory,
  JocaMemoryRestoreInput,
  JocaMemoryScopeInput,
  JocaMemorySnapshot,
  JocaMemorySyncReadInput,
  JocaMemorySyncReadResult,
  JocaMemorySyncWriteInput,
  JocaMemorySyncWriteResult,
  JocaMemoryUndoInput,
  JocaMemoryWaitingResult,
} from "./jocaMemoria.ts";

export const methods = {
  jocaMemoryUndo: "joca.memoryUndo",
  jocaMemoryWaiting: "joca.memoryWaiting",
  jocaMemoryHistory: "joca.memoryHistory",
  jocaMemoryRestore: "joca.memoryRestore",
  jocaMemorySyncRead: "joca.memorySyncRead",
  jocaMemorySyncWrite: "joca.memorySyncWrite",
  jocaMemoryFolderRead: "joca.memoryFolderRead",
  jocaMemoryFolderSet: "joca.memoryFolderSet",
  jocaMemoryFolderSettle: "joca.memoryFolderSettle",
  jocaMemoryDropLeft: "joca.memoryDropLeft",
  jocaMemoryVersionDelete: "joca.memoryVersionDelete",
  jocaMemoryNotSecret: "joca.memoryNotSecret",
} as const;

const error = Schema.Union([JocaMemoryError, EnvironmentAuthorizationError]);

export const rpcs = [
  Rpc.make(methods.jocaMemoryUndo, {
    payload: JocaMemoryUndoInput,
    success: Schema.Struct({}),
    error,
  }),
  Rpc.make(methods.jocaMemoryWaiting, {
    payload: Schema.Struct({}),
    success: JocaMemoryWaitingResult,
    error,
  }),
  Rpc.make(methods.jocaMemoryHistory, {
    payload: JocaMemoryScopeInput,
    success: JocaMemoryHistory,
    error,
  }),
  Rpc.make(methods.jocaMemoryRestore, {
    payload: JocaMemoryRestoreInput,
    success: JocaMemorySnapshot,
    error,
  }),
  Rpc.make(methods.jocaMemorySyncRead, {
    payload: JocaMemorySyncReadInput,
    success: JocaMemorySyncReadResult,
    error,
  }),
  Rpc.make(methods.jocaMemorySyncWrite, {
    payload: JocaMemorySyncWriteInput,
    success: JocaMemorySyncWriteResult,
    error,
  }),
  Rpc.make(methods.jocaMemoryFolderRead, {
    payload: Schema.Struct({}),
    success: JocaMemoryFolderResult,
    error,
  }),
  Rpc.make(methods.jocaMemoryFolderSet, {
    payload: JocaMemoryFolderSetInput,
    success: JocaMemoryFolderResult,
    error,
  }),
  Rpc.make(methods.jocaMemoryFolderSettle, {
    payload: JocaMemoryFolderSettleInput,
    success: JocaMemoryFolderResult,
    error,
  }),
  Rpc.make(methods.jocaMemoryDropLeft, {
    payload: JocaMemoryDropLeftInput,
    success: JocaMemorySnapshot,
    error,
  }),
  Rpc.make(methods.jocaMemoryVersionDelete, {
    payload: JocaMemoryRestoreInput,
    success: JocaMemoryHistory,
    error,
  }),
  Rpc.make(methods.jocaMemoryNotSecret, {
    payload: JocaMemoryRestoreInput,
    success: JocaMemorySnapshot,
    error,
  }),
] as const;
