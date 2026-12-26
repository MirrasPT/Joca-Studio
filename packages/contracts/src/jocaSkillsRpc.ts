import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";

import { EnvironmentAuthorizationError } from "./auth.ts";
import {
  JocaSkillAskInput,
  JocaSkillAskResult,
  JocaSkillGoBackInput,
  JocaSkillInstallInput,
  JocaSkillPreviewInput,
  JocaSkillPreviewResult,
  JocaSkillRemoveInput,
  JocaSkillsError,
  JocaSkillsExplainInput,
  JocaSkillsExplainResult,
  JocaSkillsResult,
} from "./jocaSkills.ts";

export const methods = {
  jocaSkillsRead: "joca.skillsRead",
  jocaSkillPreview: "joca.skillPreview",
  jocaSkillInstall: "joca.skillInstall",
  jocaSkillRemove: "joca.skillRemove",
  jocaSkillGoBack: "joca.skillGoBack",
  jocaSkillsExplain: "joca.skillsExplain",
  jocaSkillAsk: "joca.skillAsk",
} as const;

const error = Schema.Union([JocaSkillsError, EnvironmentAuthorizationError]);

export const rpcs = [
  Rpc.make(methods.jocaSkillsRead, {
    payload: Schema.Struct({}),
    success: JocaSkillsResult,
    error,
  }),
  Rpc.make(methods.jocaSkillPreview, {
    payload: JocaSkillPreviewInput,
    success: JocaSkillPreviewResult,
    error,
  }),
  Rpc.make(methods.jocaSkillInstall, {
    payload: JocaSkillInstallInput,
    success: JocaSkillsResult,
    error,
  }),
  Rpc.make(methods.jocaSkillRemove, {
    payload: JocaSkillRemoveInput,
    success: JocaSkillsResult,
    error,
  }),
  Rpc.make(methods.jocaSkillGoBack, {
    payload: JocaSkillGoBackInput,
    success: JocaSkillsResult,
    error,
  }),
  Rpc.make(methods.jocaSkillsExplain, {
    payload: JocaSkillsExplainInput,
    success: JocaSkillsExplainResult,
    error,
  }),
  Rpc.make(methods.jocaSkillAsk, {
    payload: JocaSkillAskInput,
    success: JocaSkillAskResult,
    error,
  }),
] as const;
