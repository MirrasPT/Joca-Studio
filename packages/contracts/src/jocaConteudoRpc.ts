import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import { EnvironmentAuthorizationError } from "./auth.ts";
import {
  JOCA_PREVIEW_RESOLVE_METHOD,
  JocaPreviewResolveError,
  JocaPreviewResolveInput,
  JocaPreviewResolveResult,
} from "./jocaConteudo.ts";

export const methods = {
  jocaPreviewResolve: JOCA_PREVIEW_RESOLVE_METHOD,
} as const;

export const WsJocaPreviewResolveRpc = Rpc.make(methods.jocaPreviewResolve, {
  payload: JocaPreviewResolveInput,
  success: JocaPreviewResolveResult,
  error: Schema.Union([JocaPreviewResolveError, EnvironmentAuthorizationError]),
});

export const rpcs = [WsJocaPreviewResolveRpc] as const;
