// oxlint-disable effecttsgo/node-builtin-import -- koffi resolves through createRequire, and lstat must not follow links
import * as NodeFSP from "node:fs/promises";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import * as NodeWorkerThreads from "node:worker_threads";

import { JocaFilesError } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type * as ProcessRunner from "../../processRunner.ts";
import { rawAsset } from "../../rawAsset.ts";

const isJocaFilesError = Schema.is(JocaFilesError);

export type TrashMethod = "windows-recycle-bin" | "macos-trash" | "linux-gio" | "xdg-trash";

const TRASH_TIMEOUT = Duration.seconds(60);
const TRASH_COMMAND_TIMEOUT = Duration.seconds(55);

const BinAnswer = Schema.Union([
  Schema.Struct({ outcome: Schema.Literals(["recycled", "refused"]) }),
  Schema.Struct({ outcome: Schema.Literal("failed"), detail: Schema.String }),
]);
type BinAnswer = typeof BinAnswer.Type;
const decodeBinAnswer = Schema.decodeUnknownOption(BinAnswer);

// A single-executable server resolves packages on disk only through `require`.
const requireForKoffi = NodeModule.createRequire(import.meta.url);

/**
 * `IFileOperation` instead of `SHFileOperationW`: it says before acting whether the item goes to the
 * bin, so the ones that would be erased are stopped, and no window opens on the computer. It needs a
 * thread of its own because its COM objects live on the thread that creates them.
 */
const recycleOnWindows = (path: string) =>
  Effect.callback<BinAnswer>((resume) => {
    const failed = (detail: string) => resume(Effect.succeed({ outcome: "failed", detail }));
    try {
      const worker = new NodeWorkerThreads.Worker(rawAsset("joca/ficheiros/recycleBin.raw.cjs"), {
        eval: true,
        workerData: { koffiModulePath: requireForKoffi.resolve("koffi"), path },
      });
      worker.once("message", (payload) =>
        resume(
          Effect.succeed(
            Option.getOrElse(decodeBinAnswer(payload), () => ({
              outcome: "failed" as const,
              detail: "Unreadable answer from the Recycle Bin.",
            })),
          ),
        ),
      );
      worker.once("error", (error) => failed(String(error)));
      worker.once("exit", () => failed("The Recycle Bin did not answer."));
    } catch (error) {
      failed(String(error));
    }
  });

// Unlike asking Finder, this needs no permission or desktop session, and it reports a disk without
// a Trash instead of offering to erase.
const MACOS_TRASH_SCRIPT = `ObjC.import("Foundation");
function run(argv) {
  const error = $();
  const url = $.NSURL.fileURLWithPath(argv[0]);
  if ($.NSFileManager.defaultManager.trashItemAtURLResultingItemURLError(url, null, error)) return "recycled";
  return String(error.code);
}`;

// Cocoa's own numbers, seen on macOS 27: NSFileNoSuchFileError, NSFileWriteNoPermissionError and
// NSFeatureUnsupportedError.
const MACOS_MISSING = "4";
const MACOS_DENIED = "513";
const MACOS_NO_TRASH = "3328";

const encodeTrashInfoPath = (filePath: string) =>
  filePath.split("/").map(encodeURIComponent).join("/");

async function trashLinuxXdg(
  targetPath: string,
  xdgDataHome: string,
  deletionDate: string,
): Promise<TrashMethod> {
  const filesDir = NodePath.join(xdgDataHome, "Trash", "files");
  const infoDir = NodePath.join(xdgDataHome, "Trash", "info");
  await NodeFSP.mkdir(filesDir, { recursive: true, mode: 0o700 });
  await NodeFSP.mkdir(infoDir, { recursive: true, mode: 0o700 });

  const { base, ext, name } = NodePath.parse(targetPath);
  for (let attempt = 0; attempt < 1000; attempt++) {
    const candidate = attempt === 0 ? base : `${name}.${attempt}${ext}`;
    const infoPath = NodePath.join(infoDir, `${candidate}.trashinfo`);
    try {
      await NodeFSP.writeFile(
        infoPath,
        `[Trash Info]\nPath=${encodeTrashInfoPath(targetPath)}\nDeletionDate=${deletionDate}\n`,
        { flag: "wx", mode: 0o600 },
      );
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") continue;
      throw error;
    }
    try {
      await NodeFSP.rename(targetPath, NodePath.join(filesDir, candidate));
    } catch (error) {
      await NodeFSP.rm(infoPath, { force: true });
      throw error;
    }
    return "xdg-trash";
  }
  throw new Error("Could not find a free name in the Trash.");
}

/**
 * Moves an item to the system's Recycle Bin or Trash and checks that it left the folder. It never
 * falls back to deleting for good.
 */
export const makeMoveToOsTrash = (processRunner: ProcessRunner.ProcessRunner["Service"]) =>
  Effect.fn("JocaFicheiros.moveToOsTrash")(function* (input: {
    readonly absolutePath: string;
    readonly displayPath: string;
  }) {
    const platform = yield* HostProcess.Platform;
    const failed = (cause: unknown) =>
      isJocaFilesError(cause)
        ? cause
        : new JocaFilesError({
            reason: "trash-failed",
            operation: "trash",
            path: input.displayPath,
            detail: `Could not move '${input.displayPath}' to the Recycle Bin.`,
            cause,
          });
    const unsupported = new JocaFilesError({
      reason: "trash-unsupported",
      operation: "trash",
      path: input.displayPath,
      detail: "This disk's Recycle Bin does not take this item, so nothing was deleted.",
    });
    const command = (name: string, args: ReadonlyArray<string>) =>
      processRunner.run({ command: name, args, timeout: TRASH_COMMAND_TIMEOUT }).pipe(
        Effect.map((result) => (result.code === 0 ? result.stdout.trim() : null)),
        Effect.orElseSucceed(() => null),
      );

    const move = Effect.gen(function* () {
      if (platform === "win32") {
        const answer = yield* recycleOnWindows(input.absolutePath);
        if (answer.outcome === "refused") return yield* unsupported;
        if (answer.outcome === "failed") return yield* failed(answer.detail);
        return "windows-recycle-bin" as const;
      }
      if (platform === "darwin") {
        const answer = yield* command("osascript", [
          "-l",
          "JavaScript",
          "-e",
          MACOS_TRASH_SCRIPT,
          input.absolutePath,
        ]);
        if (answer === MACOS_NO_TRASH) return yield* unsupported;
        if (answer === MACOS_MISSING) {
          return yield* new JocaFilesError({
            reason: "not-found",
            operation: "trash",
            path: input.displayPath,
            detail: `'${input.displayPath}' no longer exists.`,
          });
        }
        if (answer === MACOS_DENIED) {
          return yield* new JocaFilesError({
            reason: "trash-denied",
            operation: "trash",
            path: input.displayPath,
            detail: `'${input.displayPath}' is locked or cannot be removed by this account.`,
          });
        }
        if (answer !== "recycled") return yield* failed(`macOS answered ${answer}.`);
        return "macos-trash" as const;
      }
      if ((yield* command("gio", ["trash", "--", input.absolutePath])) !== null) {
        return "linux-gio" as const;
      }
      const environment = yield* HostProcess.Environment;
      const home = yield* HostProcess.HomeDirectory;
      const dataHome = environment.XDG_DATA_HOME;
      const now = yield* DateTime.nowInCurrentZone.pipe(
        Effect.provide(DateTime.layerCurrentZoneLocal),
      );
      return yield* Effect.tryPromise({
        try: () =>
          trashLinuxXdg(
            input.absolutePath,
            dataHome && NodePath.isAbsolute(dataHome)
              ? dataHome
              : NodePath.join(home, ".local", "share"),
            DateTime.formatIsoOffset(now).slice(0, 19),
          ),
        // Another disk: only a copy would reach this Trash.
        catch: (cause) =>
          (cause as NodeJS.ErrnoException).code === "EXDEV" ? unsupported : failed(cause),
      });
    });

    const method = yield* move.pipe(
      Effect.timeoutOrElse({
        duration: TRASH_TIMEOUT,
        orElse: () =>
          Effect.fail(
            new JocaFilesError({
              reason: "timeout",
              operation: "trash",
              path: input.displayPath,
              detail: `Moving '${input.displayPath}' to the Recycle Bin is taking too long.`,
            }),
          ),
      }),
    );

    const stillExists = yield* Effect.promise(() =>
      NodeFSP.lstat(input.absolutePath).then(
        () => true,
        (error: NodeJS.ErrnoException) => error.code !== "ENOENT",
      ),
    );
    if (stillExists) return yield* failed("The item is still in its folder.");
    return method;
  });
