import {
  type AuthEnvironmentScope,
  AuthSettingsWriteScope,
  type JocaFilesAuthorizeRootInput,
  type JocaFilesChangeInput,
  type JocaFilesListInput,
  type JocaFilesRootsInput,
  type JocaFilesThumbnailInput,
  WS_METHODS,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import * as JocaFicheiros from "./JocaFicheiros.ts";

export const services = JocaFicheiros.layer;

/** Seeing past the project takes `settings:write`, whatever `clientRpcRequiredScopes` let through. */
export const handlers = Effect.fn("JocaFicheiros.handlers")(function* (
  scopes: ReadonlyArray<AuthEnvironmentScope>,
) {
  const files = yield* JocaFicheiros.JocaFicheiros;
  const caller: JocaFicheiros.JocaFilesCallOptions = {
    callerKind: scopes.includes(AuthSettingsWriteScope) ? "human-session" : "restricted",
  };
  return {
    [WS_METHODS.jocaFilesRoots]: (input: JocaFilesRootsInput) => files.listRoots(input, caller),
    [WS_METHODS.jocaFilesAuthorizeRoot]: (input: JocaFilesAuthorizeRootInput) =>
      files.authorizeRoot(input, caller),
    [WS_METHODS.jocaFilesList]: (input: JocaFilesListInput) => files.listDirectory(input, caller),
    [WS_METHODS.jocaFilesChange]: (input: JocaFilesChangeInput) => files.change(input, caller),
    [WS_METHODS.jocaFilesThumbnail]: (input: JocaFilesThumbnailInput) =>
      files.getThumbnail(input, caller),
  };
});
