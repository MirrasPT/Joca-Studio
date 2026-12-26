// oxlint-disable effecttsgo/node-builtin-import -- Effect's realPath keeps the requested letter case.
import * as NodeFSP from "node:fs/promises";

import * as Effect from "effect/Effect";
import * as Path from "effect/Path";

import * as ServerConfig from "../config.ts";
import { isWithinRoot } from "../workspace/KnownWorkspaces.ts";

export const serverBrowserDownloadsDir = (path: Pick<Path.Path, "join">, stateDir: string) =>
  path.join(stateDir, "server-browser", "downloads");

/**
 * Builds a check for the server's own data, which client file reads do not serve. Attachments,
 * browser captures and downloads live in the same folder, but chats show them by path.
 */
export const makeIsServerInternalPath = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const path = yield* Path.Path;
  // Native realpath returns the on-disk letter case.
  const realPath = (value: string) =>
    Effect.promise(() => NodeFSP.realpath(value).catch(() => path.resolve(value)));
  return Effect.fn("ServerInternalPaths.isServerInternalPath")(function* (filePath: string) {
    const [file, stateDir, secretsDir, ...shown] = yield* Effect.forEach(
      [
        filePath,
        config.stateDir,
        config.secretsDir,
        config.attachmentsDir,
        config.browserArtifactsDir,
        serverBrowserDownloadsDir(path, config.stateDir),
      ],
      realPath,
      { concurrency: "unbounded" },
    );
    return (
      isWithinRoot(path, file!, secretsDir!) ||
      (file !== stateDir &&
        isWithinRoot(path, file!, stateDir!) &&
        !shown.some((folder) => isWithinRoot(path, file!, folder))) ||
      // macOS does not resolve `/dev/fd/N` to the open file's path.
      isWithinRoot(path, file!, "/dev/fd")
    );
  });
});
