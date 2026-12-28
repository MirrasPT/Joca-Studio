import {
  AuthOrchestrationReadScope,
  AuthProvidersManageScope,
  AuthSettingsWriteScope,
} from "./auth.ts";
import { methods } from "./jocaGithubRpc.ts";

export const serverScopes = {
  [methods.jocaGithubOverview]: AuthOrchestrationReadScope,
  [methods.jocaGithubStatus]: AuthOrchestrationReadScope,
} as const;

export const clientScopes = {
  [methods.jocaGithubAccount]: AuthProvidersManageScope,
  [methods.jocaGithubTrust]: AuthSettingsWriteScope,
} as const;

export const aggregates = {
  [methods.jocaGithubOverview]: "github",
  [methods.jocaGithubStatus]: "github",
  [methods.jocaGithubAccount]: "github",
  [methods.jocaGithubTrust]: "github",
} as const;
