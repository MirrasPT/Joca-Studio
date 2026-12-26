// oxlint-disable effecttsgo/node-builtin-import -- the worker loads the SDK before Effect runs.
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

// createRequire preserves adjacent Webpack chunks and native modules in bundled/SEA builds.
const requireOwn = NodeModule.createRequire(import.meta.url);
let requireCursorSdk = requireOwn;
let sdk: typeof import("@cursor/sdk") | undefined;
let sqlite: typeof import("@cursor/sdk/sqlite") | undefined;
let missingHelper: string | undefined;

/**
 * Loads the SDK from `directory`, which comes from `ProviderSdks`; without one it stays a normal
 * dependency, in development only. The SDK leaves `zod` to whoever installs it, and a downloaded
 * one gets the app's.
 */
export function useCursorSdkFrom(directory: string | undefined): void {
  if (directory === undefined || requireCursorSdk !== requireOwn) return;
  // Node reports modules by their real path, and the data folder can be behind a link.
  const root = NodeURL.pathToFileURL(`${NodeFS.realpathSync(directory)}/node_modules/`).href;
  NodeModule.registerHooks({
    resolve: (specifier, context, next) =>
      /^zod(?:\/|$)/u.test(specifier) && context.parentURL?.startsWith(root)
        ? next(requireOwn.resolve(specifier), context)
        : next(specifier, context),
  });
  requireCursorSdk = NodeModule.createRequire(root);
}

/**
 * The SDK looks for its helper programs from the running program upwards before it looks beside
 * itself, so a package of the same name in any folder above the app would run. This names the
 * downloaded ones instead, over anything the environment says. Only for the process that runs
 * agents, which shares its environment with nothing else.
 */
export function useCursorSdkHelpersFrom(directory: string | undefined): void {
  if (directory === undefined) return;
  // oxlint-disable-next-line t3code/no-global-process-runtime -- must match what the SDK reads.
  const { platform, arch } = process;
  const helpers = NodePath.join(
    NodeFS.realpathSync(directory),
    `node_modules/@cursor/sdk-${platform}-${arch}`,
  );
  const exe = platform === "win32" ? ".exe" : "";
  const vendor = NodePath.join(helpers, "vendor");
  const ripgrep = NodePath.join(helpers, `bin/rg${exe}`);
  const sandbox = NodePath.join(helpers, `bin/cursorsandbox${exe}`);
  Object.assign(process.env, {
    CURSOR_TREE_SITTER_VENDOR_DIR: vendor,
    CURSOR_RIPGREP_PATH: ripgrep,
    CURSOR_SDK_SANDBOX_BINARY: sandbox,
  });
  // The SDK takes these paths on trust, so a missing file is only noticed here.
  missingHelper = [
    NodePath.join(vendor, "tree-sitter/index.js"),
    NodePath.join(vendor, "tree-sitter-bash/index.js"),
    ripgrep,
    sandbox,
  ].find((file) => !NodeFS.existsSync(file));
}

export function loadCursorSdk(): typeof import("@cursor/sdk") {
  if (missingHelper !== undefined) {
    throw new Error(`The downloaded Cursor SDK cannot be used: ${missingHelper} is missing.`);
  }
  if (sdk !== undefined) return sdk;
  if (requireCursorSdk === requireOwn && !import.meta.url.endsWith(".ts")) {
    throw new Error("The Cursor SDK was not downloaded.");
  }
  const start = performance.now();
  sdk = requireCursorSdk("@cursor/sdk") as typeof import("@cursor/sdk");
  if (process.env.T3CODE_STARTUP_PROFILE_DIR) {
    performance.measure("provider.cursor.importSdk", { start });
  }
  return sdk;
}

export function loadCursorSqlite(): typeof import("@cursor/sdk/sqlite") {
  if (sqlite !== undefined) return sqlite;
  const start = performance.now();
  sqlite = requireCursorSdk("@cursor/sdk/sqlite") as typeof import("@cursor/sdk/sqlite");
  if (process.env.T3CODE_STARTUP_PROFILE_DIR) {
    performance.measure("provider.cursor.importSqliteStore", { start });
  }
  return sqlite;
}

export type CursorSdkErrorKind = "AuthenticationError" | "ConfigurationError" | "CursorSdkError";

const CURSOR_SDK_ERROR_KIND = Symbol.for("@t3tools/provider-cursor/sdkErrorKind");

export function tagCursorSdkError(error: Error, kind: CursorSdkErrorKind): Error {
  Reflect.set(error, CURSOR_SDK_ERROR_KIND, kind);
  return error;
}

export function getCursorSdkErrorKind(cause: unknown): CursorSdkErrorKind | undefined {
  if (typeof cause !== "object" || cause === null) return undefined;
  const tagged = Reflect.get(cause, CURSOR_SDK_ERROR_KIND);
  if (
    tagged === "AuthenticationError" ||
    tagged === "ConfigurationError" ||
    tagged === "CursorSdkError"
  ) {
    return tagged;
  }
  if (isCursorSdkError(cause, "AuthenticationError")) return "AuthenticationError";
  if (isCursorSdkError(cause, "ConfigurationError")) return "ConfigurationError";
  if (isCursorSdkError(cause, "CursorSdkError")) return "CursorSdkError";
  return undefined;
}

// Error classification must not initialize the SDK when the load itself failed.
export function isCursorSdkError<K extends CursorSdkErrorKind>(
  cause: unknown,
  kind: K,
): cause is InstanceType<(typeof import("@cursor/sdk"))[K]> {
  if (typeof cause === "object" && cause !== null) {
    const tagged = Reflect.get(cause, CURSOR_SDK_ERROR_KIND);
    if (
      tagged === kind ||
      (kind === "CursorSdkError" &&
        (tagged === "AuthenticationError" || tagged === "ConfigurationError"))
    ) {
      return true;
    }
  }
  return sdk !== undefined && cause instanceof sdk[kind];
}
