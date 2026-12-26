import * as Schema from "effect/Schema";

import {
  AuthFilesystemReadScope,
  AuthFilesystemWriteScope,
  AuthSettingsWriteScope,
} from "./auth.ts";
import { methods } from "./jocaFicheirosRpc.ts";

/** Methods guarded on both client and server (mutations & host-root authorization). */
export const clientScopes = {
  [methods.jocaFilesAuthorizeRoot]: AuthSettingsWriteScope,
  [methods.jocaFilesChange]: AuthFilesystemWriteScope,
} as const;

/** Read methods not in `clientScopes` (merged into `RPC_REQUIRED_SCOPES` by Fundação). */
export const serverScopes = {
  [methods.jocaFilesRoots]: AuthFilesystemReadScope,
  [methods.jocaFilesList]: AuthFilesystemReadScope,
  [methods.jocaFilesThumbnail]: AuthFilesystemReadScope,
} as const;

/**
 * Leaving the project folder takes `settings:write` too, so a session paired only to read files does
 * not inherit the folders and drives the owner opened for themselves.
 */
export const hostRootScopes = {
  [methods.jocaFilesList]: AuthFilesystemReadScope,
  [methods.jocaFilesThumbnail]: AuthFilesystemReadScope,
  [methods.jocaFilesChange]: AuthFilesystemWriteScope,
} as const;

const RootKind = Schema.Struct({ rootRef: Schema.Struct({ kind: Schema.String }) });
const isHost = Schema.is(
  Schema.Struct({ rootRef: Schema.Struct({ kind: Schema.Literal("host") }) }),
);
const hasChangeRefs = Schema.is(
  Schema.Struct({ sourceRef: RootKind, destinationRef: Schema.optional(RootKind) }),
);

export const reachesHostRoot = (input: unknown): boolean =>
  isHost(input) ||
  (hasChangeRefs(input) && (isHost(input.sourceRef) || isHost(input.destinationRef)));

/** Telemetry aggregate labels for `RpcInstrumentation.ts`. */
export const aggregates = {
  [methods.jocaFilesRoots]: "filesystem",
  [methods.jocaFilesAuthorizeRoot]: "filesystem",
  [methods.jocaFilesList]: "filesystem",
  [methods.jocaFilesChange]: "filesystem",
  [methods.jocaFilesThumbnail]: "filesystem",
} as const;
