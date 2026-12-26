import { AuthOrchestrationReadScope, AuthSettingsWriteScope } from "./auth.ts";
import { methods } from "./jocaAssistentesRpc.ts";

export const serverScopes = {
  [methods.jocaAssistantsSubscribe]: AuthOrchestrationReadScope,
  [methods.jocaAssistantSkillsRead]: AuthOrchestrationReadScope,
  [methods.jocaAssistantMoveRead]: AuthOrchestrationReadScope,
} as const;

export const clientScopes = {
  [methods.jocaAssistantCreate]: AuthSettingsWriteScope,
  [methods.jocaAssistantUpdate]: AuthSettingsWriteScope,
  [methods.jocaAssistantImageSet]: AuthSettingsWriteScope,
  [methods.jocaAssistantDelete]: AuthSettingsWriteScope,
  [methods.jocaAssistantImportRetry]: AuthSettingsWriteScope,
  [methods.jocaAssistantImportEnd]: AuthSettingsWriteScope,
  [methods.jocaAssistantSkillsSet]: AuthSettingsWriteScope,
  [methods.jocaAssistantLeave]: AuthSettingsWriteScope,
  [methods.jocaAssistantReceive]: AuthSettingsWriteScope,
  [methods.jocaAssistantRoutinesStart]: AuthSettingsWriteScope,
  [methods.jocaAssistantRoutinesStop]: AuthSettingsWriteScope,
  [methods.jocaAssistantsInBackup]: AuthSettingsWriteScope,
  [methods.jocaAssistantFromBackup]: AuthSettingsWriteScope,
} as const;

export const aggregates = {
  [methods.jocaAssistantsSubscribe]: "assistentes",
  [methods.jocaAssistantCreate]: "assistentes",
  [methods.jocaAssistantUpdate]: "assistentes",
  [methods.jocaAssistantImageSet]: "assistentes",
  [methods.jocaAssistantDelete]: "assistentes",
  [methods.jocaAssistantImportRetry]: "assistentes",
  [methods.jocaAssistantImportEnd]: "assistentes",
  [methods.jocaAssistantSkillsRead]: "assistentes",
  [methods.jocaAssistantSkillsSet]: "assistentes",
  [methods.jocaAssistantLeave]: "assistentes",
  [methods.jocaAssistantReceive]: "assistentes",
  [methods.jocaAssistantMoveRead]: "assistentes",
  [methods.jocaAssistantRoutinesStart]: "assistentes",
  [methods.jocaAssistantRoutinesStop]: "assistentes",
  [methods.jocaAssistantsInBackup]: "assistentes",
  [methods.jocaAssistantFromBackup]: "assistentes",
} as const;
