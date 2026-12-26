// oxlint-disable effecttsgo/node-builtin-import -- atomic claims on names need the raw link, mkdir and rename calls
import * as NodeFSP from "node:fs/promises";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";

const codeOf = (error: unknown) => (error as NodeJS.ErrnoException | undefined)?.code;

const failure = (code: string, target: string): NodeJS.ErrnoException =>
  Object.assign(new Error(`${code}: could not move to '${target}'.`), { code });

type MoveFile = {
  readonly async: (
    source: string,
    target: string,
    flags: number,
    done: (error: unknown, moved: number) => void,
  ) => void;
};
// A single-executable server resolves packages on disk only through `require`.
const requireForKoffi = NodeModule.createRequire(import.meta.url);
let moveFile: MoveFile | undefined;

/** `fs.rename` always asks Windows to replace. Without that flag the check and the move are one. */
async function moveOnWindows(source: string, target: string): Promise<void> {
  moveFile ??= (requireForKoffi("koffi") as typeof import("koffi"))
    .load("kernel32.dll")
    .func("__stdcall", "MoveFileExW", "int", ["str16", "str16", "uint32"]) as unknown as MoveFile;
  const { async: move } = moveFile;
  const moved = await new Promise<number>((resolve, reject) =>
    move(
      NodePath.win32.toNamespacedPath(source),
      NodePath.win32.toNamespacedPath(target),
      0,
      (error, result) => (error ? reject(error) : resolve(result)),
    ),
  );
  if (moved !== 0) return;
  const [from, folder, taken] = await Promise.all([
    NodeFSP.lstat(source),
    NodeFSP.stat(NodePath.dirname(target)),
    NodeFSP.lstat(target).then(
      () => true,
      () => false,
    ),
  ]);
  throw failure(taken ? "EEXIST" : from.dev !== folder.dev ? "EXDEV" : "EPERM", target);
}

/** Holds the name with an empty item of our own, which `rename` may then replace. */
async function moveOverPlaceholder(source: string, target: string, directory: boolean) {
  if (directory) await NodeFSP.mkdir(target);
  else await (await NodeFSP.open(target, "wx")).close();
  try {
    await NodeFSP.rename(source, target);
  } catch (error) {
    // `rmdir` keeps a folder that someone filled meanwhile.
    await (directory ? NodeFSP.rmdir(target) : NodeFSP.unlink(target)).catch(() => undefined);
    throw error;
  }
}

/** Moves an item to a free name. A name taken meanwhile fails with `EEXIST` or `ENOTEMPTY`. */
export async function moveNoReplace(
  source: string,
  target: string,
  platform: NodeJS.Platform,
): Promise<void> {
  if (platform === "win32") return moveOnWindows(source, target);
  const stat = await NodeFSP.lstat(source);
  if (!stat.isFile()) return moveOverPlaceholder(source, target, stat.isDirectory());
  try {
    await NodeFSP.link(source, target);
  } catch (error) {
    if (codeOf(error) === "EEXIST" || codeOf(error) === "EXDEV") throw error;
    // FAT and some network disks have no hard links.
    return moveOverPlaceholder(source, target, false);
  }
  await NodeFSP.unlink(source).catch(async (error: unknown) => {
    await NodeFSP.unlink(target);
    throw error;
  });
}
