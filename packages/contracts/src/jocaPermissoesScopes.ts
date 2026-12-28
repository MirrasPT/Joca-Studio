import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthSettingsWriteScope,
} from "./auth.ts";
import { methods } from "./jocaPermissoesRpc.ts";

export const serverScopes = {
  [methods.jocaPermissionsSubscribe]: AuthOrchestrationReadScope,
  // It may show a secret: only for who could answer.
  [methods.jocaRequestRead]: AuthOrchestrationOperateScope,
} as const;

export const clientScopes = {
  [methods.jocaPermissionDecide]: AuthOrchestrationOperateScope,
  [methods.jocaPermissionDecideByVoice]: AuthOrchestrationOperateScope,
  [methods.jocaPermissionSet]: AuthSettingsWriteScope,
  [methods.jocaChatPermissionRemove]: AuthSettingsWriteScope,
  [methods.jocaChatYoloSet]: AuthSettingsWriteScope,
  [methods.jocaAssistantsSuspend]: AuthOrchestrationOperateScope,
} as const;

export const aggregates = {
  [methods.jocaPermissionsSubscribe]: "permissoes",
  [methods.jocaPermissionDecide]: "permissoes",
  [methods.jocaPermissionDecideByVoice]: "permissoes",
  [methods.jocaRequestRead]: "permissoes",
  [methods.jocaPermissionSet]: "permissoes",
  [methods.jocaChatPermissionRemove]: "permissoes",
  [methods.jocaChatYoloSet]: "permissoes",
  [methods.jocaAssistantsSuspend]: "permissoes",
} as const;
