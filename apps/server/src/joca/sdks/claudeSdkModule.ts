// oxlint-disable effecttsgo/node-builtin-import -- the history worker loads this without Effect.
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

export type ClaudeSdk = typeof import("@anthropic-ai/claude-agent-sdk");

/** `directory` comes from `ProviderSdks`; without one the SDK is a normal dependency, in development only. */
export const importClaudeSdk = (
  directory: string | undefined,
  moduleUrl = import.meta.url,
): Promise<ClaudeSdk> => {
  if (directory === undefined && !moduleUrl.endsWith(".ts")) {
    return Promise.reject(new Error("The Claude Agent SDK was not downloaded."));
  }
  // Resolved by hand: a single executable can import a file, but not a package by its name.
  const entry =
    directory === undefined
      ? NodeModule.createRequire(import.meta.url).resolve("@anthropic-ai/claude-agent-sdk")
      : NodePath.join(directory, "node_modules/@anthropic-ai/claude-agent-sdk/sdk.mjs");
  return import(NodeURL.pathToFileURL(entry).href);
};
