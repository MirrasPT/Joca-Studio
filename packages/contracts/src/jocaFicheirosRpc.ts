import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";

import { EnvironmentAuthorizationError } from "./auth.ts";
import {
  JocaFilesAuthorizeRootInput,
  JocaFilesAuthorizeRootResult,
  JocaFilesChangeInput,
  JocaFilesChangeResult,
  JocaFilesError,
  JocaFilesListInput,
  JocaFilesListResult,
  JocaFilesRootsInput,
  JocaFilesRootsResult,
  JocaFilesThumbnailInput,
  JocaFilesThumbnailResult,
} from "./jocaFicheiros.ts";

export const methods = {
  jocaFilesRoots: "joca.filesRoots",
  jocaFilesAuthorizeRoot: "joca.filesAuthorizeRoot",
  jocaFilesList: "joca.filesList",
  jocaFilesChange: "joca.filesChange",
  jocaFilesThumbnail: "joca.filesThumbnail",
} as const;

export const WsJocaFilesRootsRpc = Rpc.make(methods.jocaFilesRoots, {
  payload: JocaFilesRootsInput,
  success: JocaFilesRootsResult,
  error: Schema.Union([JocaFilesError, EnvironmentAuthorizationError]),
});

export const WsJocaFilesAuthorizeRootRpc = Rpc.make(methods.jocaFilesAuthorizeRoot, {
  payload: JocaFilesAuthorizeRootInput,
  success: JocaFilesAuthorizeRootResult,
  error: Schema.Union([JocaFilesError, EnvironmentAuthorizationError]),
});

export const WsJocaFilesListRpc = Rpc.make(methods.jocaFilesList, {
  payload: JocaFilesListInput,
  success: JocaFilesListResult,
  error: Schema.Union([JocaFilesError, EnvironmentAuthorizationError]),
});

export const WsJocaFilesChangeRpc = Rpc.make(methods.jocaFilesChange, {
  payload: JocaFilesChangeInput,
  success: JocaFilesChangeResult,
  error: Schema.Union([JocaFilesError, EnvironmentAuthorizationError]),
});

export const WsJocaFilesThumbnailRpc = Rpc.make(methods.jocaFilesThumbnail, {
  payload: JocaFilesThumbnailInput,
  success: JocaFilesThumbnailResult,
  error: Schema.Union([JocaFilesError, EnvironmentAuthorizationError]),
});

export const rpcs = [
  WsJocaFilesRootsRpc,
  WsJocaFilesAuthorizeRootRpc,
  WsJocaFilesListRpc,
  WsJocaFilesChangeRpc,
  WsJocaFilesThumbnailRpc,
] as const;
