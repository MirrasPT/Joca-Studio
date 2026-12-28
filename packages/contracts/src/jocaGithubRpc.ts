import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";

import { EnvironmentAuthorizationError } from "./auth.ts";
import {
  JocaGithubAccountInput,
  JocaGithubAccountResult,
  JocaGithubError,
  JocaGithubOverview,
  JocaGithubProjectStatus,
  JocaGithubStatusInput,
  JocaGithubTrustInput,
  JocaGithubTrustResult,
} from "./jocaGithub.ts";

export const methods = {
  jocaGithubOverview: "joca.githubOverview",
  jocaGithubStatus: "joca.githubStatus",
  jocaGithubAccount: "joca.githubAccount",
  jocaGithubTrust: "joca.githubTrust",
} as const;

const error = Schema.Union([JocaGithubError, EnvironmentAuthorizationError]);

export const rpcs = [
  Rpc.make(methods.jocaGithubOverview, {
    payload: Schema.Struct({}),
    success: JocaGithubOverview,
    error,
  }),
  Rpc.make(methods.jocaGithubStatus, {
    payload: JocaGithubStatusInput,
    success: JocaGithubProjectStatus,
    error,
  }),
  Rpc.make(methods.jocaGithubAccount, {
    payload: JocaGithubAccountInput,
    success: JocaGithubAccountResult,
    error,
  }),
  Rpc.make(methods.jocaGithubTrust, {
    payload: JocaGithubTrustInput,
    success: JocaGithubTrustResult,
    error,
  }),
] as const;
