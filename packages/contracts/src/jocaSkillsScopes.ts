import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthSettingsWriteScope,
} from "./auth.ts";
import { methods } from "./jocaSkillsRpc.ts";

export const serverScopes = {
  [methods.jocaSkillsRead]: AuthOrchestrationReadScope,
} as const;

export const clientScopes = {
  [methods.jocaSkillPreview]: AuthSettingsWriteScope,
  [methods.jocaSkillInstall]: AuthSettingsWriteScope,
  [methods.jocaSkillRemove]: AuthSettingsWriteScope,
  [methods.jocaSkillGoBack]: AuthSettingsWriteScope,
  [methods.jocaSkillsExplain]: AuthOrchestrationOperateScope,
  [methods.jocaSkillAsk]: AuthOrchestrationOperateScope,
} as const;

export const aggregates = {
  [methods.jocaSkillsRead]: "skills",
  [methods.jocaSkillPreview]: "skills",
  [methods.jocaSkillInstall]: "skills",
  [methods.jocaSkillRemove]: "skills",
  [methods.jocaSkillGoBack]: "skills",
  [methods.jocaSkillsExplain]: "skills",
  [methods.jocaSkillAsk]: "skills",
} as const;
