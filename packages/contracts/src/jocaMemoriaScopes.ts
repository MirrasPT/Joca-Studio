import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthSettingsWriteScope,
} from "./auth.ts";
import { methods } from "./jocaMemoriaRpc.ts";

export const serverScopes = {
  [methods.jocaMemoryWaiting]: AuthOrchestrationReadScope,
  [methods.jocaMemoryHistory]: AuthOrchestrationReadScope,
  [methods.jocaMemorySyncRead]: AuthOrchestrationReadScope,
  [methods.jocaMemoryFolderRead]: AuthOrchestrationReadScope,
} as const;

export const clientScopes = {
  [methods.jocaMemoryUndo]: AuthOrchestrationOperateScope,
  [methods.jocaMemoryRestore]: AuthOrchestrationOperateScope,
  [methods.jocaMemorySyncWrite]: AuthOrchestrationOperateScope,
  [methods.jocaMemoryFolderSet]: AuthSettingsWriteScope,
  [methods.jocaMemoryFolderSettle]: AuthSettingsWriteScope,
  [methods.jocaMemoryDropLeft]: AuthOrchestrationOperateScope,
  [methods.jocaMemoryVersionDelete]: AuthOrchestrationOperateScope,
  [methods.jocaMemoryNotSecret]: AuthOrchestrationOperateScope,
} as const;

export const aggregates = {
  [methods.jocaMemoryUndo]: "memory",
  [methods.jocaMemoryWaiting]: "memory",
  [methods.jocaMemoryHistory]: "memory",
  [methods.jocaMemoryRestore]: "memory",
  [methods.jocaMemorySyncRead]: "memory",
  [methods.jocaMemorySyncWrite]: "memory",
  [methods.jocaMemoryFolderRead]: "memory",
  [methods.jocaMemoryFolderSet]: "memory",
  [methods.jocaMemoryFolderSettle]: "memory",
  [methods.jocaMemoryDropLeft]: "memory",
  [methods.jocaMemoryVersionDelete]: "memory",
  [methods.jocaMemoryNotSecret]: "memory",
} as const;
