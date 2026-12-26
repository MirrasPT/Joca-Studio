// oxlint-disable effecttsgo/node-builtin-import -- filesystem explorer performs direct Dirent scans, cross-device copies, and atomic root authorization writes
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import * as HostProcess from "@t3tools/shared/HostProcess";
import * as KeyedLock from "@t3tools/shared/KeyedLock";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SecureRandom from "effect/crypto/SecureRandom";

import { makeIsServerInternalPath } from "../../auth/serverInternalPaths.ts";
import * as ServerConfig from "../../config.ts";
import { recusaDoFicheiro } from "../copias/travao.ts";
import * as ProcessRunner from "../../processRunner.ts";
import * as KnownWorkspaces from "../../workspace/KnownWorkspaces.ts";
import {
  JOCA_FILES_PAGE_LIMIT_DEFAULT,
  JOCA_FILES_PAGE_LIMIT_MAX,
  JocaFilesError,
  type JocaFileBreadcrumb,
  type JocaFileEntry,
  type JocaFileRootInfo,
  type JocaFileRootRef,
  type JocaFilesAuthorizeRootInput,
  type JocaFilesAuthorizeRootResult,
  type JocaFilesChangeInput,
  type JocaFilesChangeResult,
  type JocaFilesListInput,
  type JocaFilesListResult,
  type JocaFilesRootsInput,
  type JocaFilesRootsResult,
  type JocaFilesThumbnailInput,
  type JocaFilesThumbnailResult,
} from "@t3tools/contracts";
import {
  classifyThumbnailKind,
  isCaseOnlyRename,
  isSamePath,
  isWithinCanonicalRoot,
  nameTooLong,
  realpathWithFallback,
  resolveInsideRoot,
  type ResolvedRootPath,
  validateEntryName,
} from "./pathGuard.ts";
import { moveNoReplace } from "./moveNoReplace.ts";
import {
  buildVirtualPlaceholderRoot,
  discoverHostRoots,
  type DiscoveredHostRoot,
} from "./roots.ts";
import { makeThumbnailGenerator } from "./thumbnails.ts";
import { makeMoveToOsTrash } from "./trash.ts";

export type JocaFilesCallerKind = "human-session" | "agent" | "restricted";

export interface JocaFilesCallOptions {
  readonly callerKind?: JocaFilesCallerKind;
  /** Testing hook to exercise the EXDEV copy+verify+remove path on a single-disk machine. */
  readonly forceCrossDeviceMove?: boolean;
  /** Testing hook: what another program does between the checks and the write. */
  readonly beforeWrite?: () => Promise<void>;
}

const STAT_BATCH_SIZE = 64;
const LIST_TIMEOUT = Duration.seconds(10);
const SORT_TIMEOUT = Duration.seconds(6);
const STAGING_PREFIX = ".copying-";
const STAGING_NAME = /^\.copying-[A-Za-z0-9]{6}$/;
const ABANDONED_STAGING_MS = 24 * 60 * 60 * 1000;
// Every request to a host root resolves it, and finding the roots probes each drive.
const HOST_ROOTS_TTL = Duration.seconds(10);
const EXTENSION_MAX_LENGTH = 32;
const FAST_SORT_THRESHOLD = 2_000;
const AUTHORIZED_ROOTS_FILENAME = "joca-ficheiros-roots.json";

const AuthorizedRootsFileSchema = Schema.fromJsonString(
  Schema.Struct({
    version: Schema.Literal(1),
    authorizedRootIds: Schema.Array(Schema.String),
  }),
);
const decodeAuthorizedRootsFile = Schema.decodeUnknownOption(AuthorizedRootsFileSchema);
const encodeAuthorizedRootsFile = Schema.encodeSync(AuthorizedRootsFileSchema);

const isJocaFilesError = Schema.is(JocaFilesError);

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

function foldForFilter(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

const extensionOf = (name: string) =>
  NodePath.extname(name).toLowerCase().slice(0, EXTENSION_MAX_LENGTH);

function buildBreadcrumbs(
  rootLabel: string,
  segments: ReadonlyArray<string>,
): JocaFileBreadcrumb[] {
  const crumbs: JocaFileBreadcrumb[] = [{ label: rootLabel, path: "" }];
  for (let index = 0; index < segments.length; index++) {
    crumbs.push({
      label: segments[index]!,
      path: segments.slice(0, index + 1).join("/"),
    });
  }
  return crumbs;
}

function formatDisplayPath(
  rootDisplay: string,
  segments: ReadonlyArray<string>,
  platform: NodeJS.Platform,
): string {
  if (segments.length === 0) return rootDisplay;
  const sep = platform === "win32" ? "\\" : "/";
  const base = rootDisplay.endsWith(sep) ? rootDisplay : `${rootDisplay}${sep}`;
  return `${base}${segments.join(sep)}`;
}

/**
 * On a case-insensitive disk both names reach the same item, and the folder lists only one. Inode
 * numbers do not tell: exFAT and some network disks report zero for everything.
 */
async function isSameItem(source: string, target: string): Promise<boolean> {
  if (!(await pathExistsLstat(target))) return false;
  const names = (await NodeFSP.readdir(NodePath.dirname(target))).map((name) => name.normalize());
  return !names.includes(NodePath.basename(target).normalize());
}

async function pathExistsLstat(targetPath: string): Promise<boolean> {
  return NodeFSP.lstat(targetPath).then(
    () => true,
    (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT" || error.code === "ENOTDIR") return false;
      throw error;
    },
  );
}

const copyRefused = (sourcePath: string, detail: string) =>
  new JocaFilesError({
    reason: "path-escape",
    operation: "copy",
    path: NodePath.basename(sourcePath),
    detail,
  });

/** A disk that cannot keep dates is no reason to refuse the copy. */
const keepDates = (path: string, { atimeMs, mtimeMs }: { atimeMs: number; mtimeMs: number }) =>
  NodeFSP.utimes(path, atimeMs / 1000, mtimeMs / 1000).catch(() => undefined);

interface CopyInput {
  readonly sourcePath: string;
  readonly destPath: string;
  readonly sourceRootReal: string;
  readonly platform: NodeJS.Platform;
  readonly isForbidden: (realPath: string) => boolean;
  /** Fails when the destination folder is no longer the one that was checked. */
  readonly confirmDestination: () => Promise<void>;
}

/** Copies what links point at, but only inside `sourceRootReal` and never in a circle. */
async function safeCopyRecursive(
  input: CopyInput & { readonly circular: ReadonlyArray<string> },
): Promise<void> {
  const { platform } = input;
  const isLink = (await NodeFSP.lstat(input.sourcePath)).isSymbolicLink();
  const sourceReal = await realpathWithFallback(input.sourcePath).catch((cause: unknown) => {
    if (isLink) throw copyRefused(input.sourcePath, "Cannot copy a broken link.");
    throw cause;
  });
  if (!isWithinCanonicalRoot(input.sourceRootReal, sourceReal, platform)) {
    throw copyRefused(input.sourcePath, "Cannot copy a link that points outside this location.");
  }
  if (input.isForbidden(sourceReal)) {
    throw copyRefused(input.sourcePath, "Cannot copy the app's own data.");
  }
  const stat = await NodeFSP.lstat(sourceReal);
  if (stat.isFile()) {
    await NodeFSP.copyFile(sourceReal, input.destPath, NodeFSP.constants.COPYFILE_EXCL);
    await keepDates(input.destPath, stat);
    return;
  }
  if (!stat.isDirectory()) {
    throw copyRefused(input.sourcePath, "Only files and folders can be copied.");
  }
  if (input.circular.some((folder) => isWithinCanonicalRoot(sourceReal, folder, platform))) {
    throw copyRefused(input.sourcePath, "Cannot copy a folder with a link back to itself.");
  }
  // Closed to others while it fills, then as open as the original was.
  await NodeFSP.mkdir(input.destPath, { mode: 0o700 });
  for (const child of await NodeFSP.readdir(sourceReal)) {
    await safeCopyRecursive({
      ...input,
      sourcePath: NodePath.join(sourceReal, child),
      destPath: NodePath.join(input.destPath, child),
      circular: [...input.circular, sourceReal],
    });
  }
  // Last: each item written inside changes the folder's own date. The owner keeps write access, so
  // a copy that fails later can still be removed.
  await keepDates(input.destPath, stat);
  await NodeFSP.chmod(input.destPath, (stat.mode & 0o7777) | 0o200).catch(() => undefined);
}

/** Copies this process is making now, whatever their age. */
const liveStagings = new Set<string>();

/** A crash leaves these behind; the copy they belong to never got its name. */
async function removeAbandonedStaging(folder: string, now: number): Promise<void> {
  for (const name of await NodeFSP.readdir(folder)) {
    if (!STAGING_NAME.test(name) || liveStagings.has(name)) continue;
    const staging = NodePath.join(folder, name);
    const stat = await NodeFSP.lstat(staging);
    if (!stat.isDirectory() || now - stat.mtimeMs < ABANDONED_STAGING_MS) continue;
    const contents = await NodeFSP.readdir(staging);
    if (contents.every((item) => item === "item")) await NodeFSP.rm(staging, { recursive: true });
  }
}

/** Fills a hidden sibling first, so a failed copy leaves nothing under the final name. */
async function copyIntoPlace(input: CopyInput, now: number): Promise<void> {
  const destDir = NodePath.dirname(input.destPath);
  await removeAbandonedStaging(destDir, now).catch(() => undefined);
  await input.confirmDestination();
  const staging = await NodeFSP.mkdtemp(NodePath.join(destDir, STAGING_PREFIX));
  liveStagings.add(NodePath.basename(staging));
  try {
    const staged = NodePath.join(staging, "item");
    const circular = [await realpathWithFallback(destDir)];
    await safeCopyRecursive({ ...input, destPath: staged, circular });
    await input.confirmDestination();
    await moveNoReplace(staged, input.destPath, input.platform);
  } finally {
    // Its failure must not hide the copy's own, nor undo a copy already in place.
    await NodeFSP.rm(staging, { recursive: true, force: true }).catch(() => undefined);
    liveStagings.delete(NodePath.basename(staging));
  }
}

/** Every file below an item with its size and date. Links count as links: only they are removed. */
async function snapshot(item: string): Promise<ReadonlyMap<string, string>> {
  const found = new Map<string, string>();
  const visit = async (path: string) => {
    const stat = await NodeFSP.lstat(path, { bigint: true });
    const place = NodePath.relative(item, path);
    if (stat.isDirectory()) {
      found.set(place, "folder");
      for (const child of await NodeFSP.readdir(path)) await visit(NodePath.join(path, child));
    } else if (stat.isSymbolicLink()) {
      found.set(place, `link ${await NodeFSP.readlink(path)}`);
    } else {
      found.set(place, `${stat.size} ${stat.mtimeNs}`);
    }
  };
  await visit(item);
  return found;
}

/** Renames `photo.jpg` to `photo (label).jpg`, shortened if needed to fit in a name. */
async function moveToLabelledName(
  path: string,
  label: string,
  platform: NodeJS.Platform,
): Promise<string> {
  const isDirectory = (await NodeFSP.lstat(path)).isDirectory();
  const extension = isDirectory ? "" : NodePath.extname(path);
  const stem = [...NodePath.basename(path, extension)];
  for (let index = 1; ; index++) {
    const suffix = ` (${label}${index === 1 ? "" : ` ${index}`})${extension}`;
    while (stem.length > 1 && Buffer.byteLength(stem.join("") + suffix) > 255) stem.pop();
    const target = NodePath.join(NodePath.dirname(path), stem.join("") + suffix);
    try {
      await moveNoReplace(path, target, platform);
      return target;
    } catch (error) {
      const { code } = error as NodeJS.ErrnoException;
      if ((code !== "EEXIST" && code !== "ENOTEMPTY") || index === 999) throw error;
    }
  }
}

/**
 * Removes the original of a finished copy, unless something in it is no longer what `before` saw.
 * It first gets a name nobody writes to, which also shows whether another program holds anything
 * inside. The name is a visible one: if the app closes here, the person still recognizes it.
 */
async function removeCopiedOriginal(input: {
  readonly path: string;
  readonly copyPath: string;
  readonly before: ReadonlyMap<string, string>;
  readonly platform: NodeJS.Platform;
}): Promise<
  | {
      readonly reason: "source-changed" | "source-incomplete";
      readonly original: string;
      readonly copy: string;
    }
  | "removed"
> {
  const { before, copyPath, path, platform } = input;
  const aside = await moveToLabelledName(path, "moving", platform);
  // Somebody may have taken the name meanwhile. Then the original keeps the other one.
  const putBack = () =>
    moveNoReplace(aside, path, platform).then(
      () => path,
      () => aside,
    );
  const after = await snapshot(aside).catch(() => null);
  if (
    after?.size === before.size &&
    [...before].every(([key, value]) => after.get(key) === value)
  ) {
    try {
      await NodeFSP.rm(aside, { recursive: true });
      return "removed";
    } catch (error) {
      // It may have stopped half way: then the copy is the only whole one.
      const left = await snapshot(aside).catch(() => null);
      const original = await putBack();
      if (left === null || [...before.keys()].every((key) => left.has(key))) throw error;
      return { reason: "source-incomplete", original, copy: copyPath };
    }
  }
  const original = await putBack();
  const copy = await moveToLabelledName(copyPath, "older copy", platform).catch(() => copyPath);
  return { reason: "source-changed", original, copy };
}

async function allocateNonCollidingName(
  parentDir: string,
  desiredName: string,
  isDirectory: boolean,
  platform: NodeJS.Platform,
  copyWord = "copy",
): Promise<string> {
  // Disks take names of 255 characters: UTF-16 units on Windows, bytes elsewhere.
  const tooLong = (name: string) =>
    (platform === "win32" ? name.length : Buffer.byteLength(name)) > 255;
  if (!(await pathExistsLstat(NodePath.join(parentDir, desiredName)))) {
    return desiredName;
  }
  const lastPart = isDirectory ? "" : NodePath.extname(desiredName);
  // "1. A long sentence" has no extension: all of it can be shortened.
  const ext = lastPart.length > 32 ? "" : lastPart;
  const stem = ext ? desiredName.slice(0, -ext.length) : desiredName;
  for (let index = 1; index <= 999; index++) {
    const suffix = index === 1 ? ` (${copyWord})` : ` (${copyWord} ${index})`;
    const letters = Array.from(stem);
    while (letters.length > 1 && tooLong(letters.join("") + suffix + ext)) letters.pop();
    const candidate = `${letters.join("")}${suffix}${ext}`;
    if (!(await pathExistsLstat(NodePath.join(parentDir, candidate)))) {
      return candidate;
    }
  }
  throw new JocaFilesError({
    reason: "conflict",
    operation: "copy",
    path: desiredName,
    detail: `Could not find a free copy name for '${desiredName}'.`,
  });
}

export class JocaFicheiros extends Context.Service<
  JocaFicheiros,
  {
    readonly listRoots: (
      input: JocaFilesRootsInput,
      options?: JocaFilesCallOptions,
    ) => Effect.Effect<JocaFilesRootsResult, JocaFilesError>;
    readonly authorizeRoot: (
      input: JocaFilesAuthorizeRootInput,
      options?: JocaFilesCallOptions,
    ) => Effect.Effect<JocaFilesAuthorizeRootResult, JocaFilesError>;
    readonly listDirectory: (
      input: JocaFilesListInput,
      options?: JocaFilesCallOptions,
    ) => Effect.Effect<JocaFilesListResult, JocaFilesError>;
    readonly change: (
      input: JocaFilesChangeInput,
      options?: JocaFilesCallOptions,
    ) => Effect.Effect<JocaFilesChangeResult, JocaFilesError>;
    readonly getThumbnail: (
      input: JocaFilesThumbnailInput,
      options?: JocaFilesCallOptions,
    ) => Effect.Effect<JocaFilesThumbnailResult, JocaFilesError>;
  }
>()("t3/joca/ficheiros/JocaFicheiros") {}

export interface JocaFicheirosDependencies {
  readonly stateDir?: string;
  readonly initialAuthorizedHostRoots?: ReadonlyArray<string>;
  readonly hostRootsOverride?: ReadonlyArray<DiscoveredHostRoot>;
  readonly sortTimeout?: Duration.Duration;
}

/** @public */
export const makeWithOptions = Effect.fn("JocaFicheiros.make")(function* (
  configOptions?: JocaFicheirosDependencies,
) {
  const config = yield* ServerConfig.ServerConfig;
  const random = yield* SecureRandom.SecureRandom;
  const processRunner = yield* ProcessRunner.ProcessRunner;
  const knownWorkspaces = yield* KnownWorkspaces.KnownWorkspaces;
  const isServerInternalPath = yield* makeIsServerInternalPath;
  const platform = yield* HostProcess.Platform;
  const homeDir = yield* HostProcess.HomeDirectory;
  const thumbnails = makeThumbnailGenerator(processRunner);
  const moveToOsTrash = makeMoveToOsTrash(processRunner);
  const mutationLocks = yield* KeyedLock.make<string>();
  const sortLocks = yield* KeyedLock.make<string>();

  const persistedRootsFile = NodePath.join(
    configOptions?.stateDir ?? config.stateDir,
    AUTHORIZED_ROOTS_FILENAME,
  );

  const stateDirReal = yield* Effect.promise(() =>
    realpathWithFallback(config.stateDir).catch(() => NodePath.resolve(config.stateDir)),
  );
  // Attachments and captures included: chats show them, the explorer does not.
  const isInAppData = (realPath: string) => isWithinCanonicalRoot(stateDirReal, realPath, platform);
  const isAppData = (realPath: string) =>
    isInAppData(realPath) ? Effect.succeed(true) : isServerInternalPath(realPath);
  // Taking a parent folder would carry the secrets past the path guard.
  const touchesAppData = (realPath: string) =>
    isInAppData(realPath) || isWithinCanonicalRoot(realPath, stateDirReal, platform);

  const runInContext = Effect.runPromiseWith(yield* Effect.context<never>());
  const refusedByRestore = (path: string) => runInContext(recusaDoFicheiro(path));

  const authorizedHostRoots = new Set<string>(configOptions?.initialAuthorizedHostRoots ?? []);

  const savedRoots = yield* Effect.promise(() =>
    NodeFSP.readFile(persistedRootsFile, "utf8").catch(() => ""),
  );
  const parsedRoots = decodeAuthorizedRootsFile(savedRoots);
  if (Option.isSome(parsedRoots)) {
    for (const id of parsedRoots.value.authorizedRootIds) authorizedHostRoots.add(id);
  }

  const persistAuthorizedRoots = Effect.fn("JocaFicheiros.persistAuthorizedRoots")(function* (
    rootIds: ReadonlySet<string>,
  ) {
    const payload = encodeAuthorizedRootsFile({
      version: 1,
      authorizedRootIds: [...rootIds].toSorted(),
    });
    const tempPath = `${persistedRootsFile}.${yield* random.uuidV4()}.tmp`;
    yield* Effect.tryPromise({
      try: async () => {
        await NodeFSP.mkdir(NodePath.dirname(persistedRootsFile), { recursive: true });
        try {
          await NodeFSP.writeFile(tempPath, payload, { encoding: "utf8", mode: 0o600 });
          await NodeFSP.rename(tempPath, persistedRootsFile);
        } catch (error) {
          await NodeFSP.rm(tempPath, { force: true }).catch(() => undefined);
          throw error;
        }
      },
      catch: (cause) =>
        new JocaFilesError({
          reason: "io",
          operation: "authorizeRoot",
          detail: "Could not save this permission.",
          cause,
        }),
    });
  });

  const discoverRoots =
    configOptions?.hostRootsOverride === undefined
      ? discoverHostRoots(homeDir, platform)
      : Effect.succeed(configOptions.hostRootsOverride);
  const loadHostRoots = yield* Effect.cachedWithTTL(discoverRoots, HOST_ROOTS_TTL);

  const resolveAuthorizedRoot = Effect.fn("JocaFicheiros.resolveAuthorizedRoot")(function* (
    rootRef: JocaFileRootRef,
    operation: string,
    options?: JocaFilesCallOptions,
  ): Effect.fn.Return<
    {
      readonly realPath: string;
      readonly displayPath: string;
      readonly label: string;
      readonly readOnly: boolean;
    },
    JocaFilesError
  > {
    const callerKind: JocaFilesCallerKind = options?.callerKind ?? "restricted";

    if (rootRef.kind === "virtual") {
      return yield* new JocaFilesError({
        reason: "virtual-unavailable",
        operation,
        detail: "The assistants' computer is not configured yet.",
      });
    }

    if (rootRef.kind === "project") {
      yield* knownWorkspaces.assertContains(rootRef.cwd).pipe(
        Effect.mapError(
          (cause) =>
            new JocaFilesError({
              cause,
              reason: "unauthorized-root",
              operation,
              path: rootRef.cwd,
              detail: "Requested project folder is not a known workspace.",
            }),
        ),
      );
      const realPath = yield* Effect.tryPromise({
        try: () => realpathWithFallback(NodePath.resolve(rootRef.cwd)),
        catch: (cause) =>
          new JocaFilesError({
            cause,
            reason: "not-found",
            operation,
            path: rootRef.cwd,
            detail: "Project folder could not be resolved on disk.",
          }),
      });
      return {
        realPath,
        displayPath: realPath,
        label: NodePath.basename(realPath) || realPath,
        readOnly: false,
      };
    }

    // Leaving the project root requires BOTH a human interactive session AND explicit root authorization.
    if (callerKind !== "human-session") {
      return yield* new JocaFilesError({
        reason: "unauthorized-root",
        operation,
        path: rootRef.rootId,
        detail: "Access outside the project folder is not permitted for this session.",
      });
    }

    if (!authorizedHostRoots.has(rootRef.rootId)) {
      return yield* new JocaFilesError({
        reason: "unauthorized-root",
        operation,
        path: rootRef.rootId,
        detail: `Host root '${rootRef.rootId}' has not been authorized for file explorer access.`,
      });
    }

    const hostRoots = yield* loadHostRoots;
    const matched = hostRoots.find((candidate) => candidate.id === rootRef.rootId);
    if (matched === undefined) {
      return yield* new JocaFilesError({
        reason: "not-found",
        operation,
        path: rootRef.rootId,
        detail: `Authorized host root '${rootRef.rootId}' is no longer available.`,
      });
    }

    const realPath = yield* Effect.tryPromise({
      try: () => realpathWithFallback(matched.realPath),
      catch: (cause) =>
        new JocaFilesError({
          cause,
          reason: "not-found",
          operation,
          path: rootRef.rootId,
          detail: `Host root '${matched.label}' could not be accessed.`,
        }),
    });
    return {
      realPath,
      displayPath: matched.displayPath,
      label: matched.label,
      readOnly: matched.readOnly,
    };
  });

  const listRoots: JocaFicheiros["Service"]["listRoots"] = Effect.fn("JocaFicheiros.listRoots")(
    function* (input, options) {
      const callerKind: JocaFilesCallerKind = options?.callerKind ?? "restricted";
      const roots: Array<JocaFileRootInfo> = [];

      if (input.projectCwd !== undefined) {
        const projectAllowed = yield* knownWorkspaces.assertContains(input.projectCwd).pipe(
          Effect.as(true),
          Effect.orElseSucceed(() => false),
        );
        if (projectAllowed) {
          const real = yield* Effect.promise(() =>
            realpathWithFallback(NodePath.resolve(input.projectCwd!)).catch(() => null),
          );
          if (real !== null) {
            roots.push({
              id: `project:${real}`,
              kind: "project",
              rootRef: { kind: "project", cwd: input.projectCwd },
              label: input.projectLabel ?? (NodePath.basename(real) || real),
              displayPath: real,
              authorized: true,
              available: true,
              readOnly: false,
            });
          }
        }
      }

      if (callerKind === "human-session") {
        const hostRoots = yield* loadHostRoots;
        for (const hostRoot of hostRoots) {
          roots.push({
            id: hostRoot.id,
            kind: hostRoot.kind,
            rootRef: { kind: "host", rootId: hostRoot.id },
            label: hostRoot.label,
            ...(hostRoot.placeId === undefined ? {} : { placeId: hostRoot.placeId }),
            displayPath: hostRoot.displayPath,
            authorized: authorizedHostRoots.has(hostRoot.id),
            available: true,
            readOnly: hostRoot.readOnly,
          });
        }
        roots.push(buildVirtualPlaceholderRoot());
      }

      return {
        platform,
        roots,
        observedAtMs: yield* Clock.currentTimeMillis,
      };
    },
  );

  const authorizeRoot: JocaFicheiros["Service"]["authorizeRoot"] = Effect.fn(
    "JocaFicheiros.authorizeRoot",
  )(function* (input, options) {
    const callerKind: JocaFilesCallerKind = options?.callerKind ?? "restricted";
    if (callerKind !== "human-session") {
      return yield* new JocaFilesError({
        reason: "unauthorized-root",
        operation: "authorizeRoot",
        path: input.rootId,
        detail: "Only an interactive user session can authorize a host root.",
      });
    }
    const hostRoots = yield* loadHostRoots;
    const matched = hostRoots.find((candidate) => candidate.id === input.rootId);
    if (matched === undefined) {
      return yield* new JocaFilesError({
        reason: "not-found",
        operation: "authorizeRoot",
        path: input.rootId,
        detail: `Host root '${input.rootId}' does not exist on this machine.`,
      });
    }

    yield* mutationLocks.withLock(
      persistedRootsFile,
      Effect.gen(function* () {
        const next = new Set(authorizedHostRoots);
        if (input.authorized) next.add(matched.id);
        else next.delete(matched.id);
        yield* persistAuthorizedRoots(next);
        if (input.authorized) authorizedHostRoots.add(matched.id);
        else authorizedHostRoots.delete(matched.id);
      }),
    );

    return {
      root: {
        id: matched.id,
        kind: matched.kind,
        rootRef: { kind: "host", rootId: matched.id },
        label: matched.label,
        ...(matched.placeId === undefined ? {} : { placeId: matched.placeId }),
        displayPath: matched.displayPath,
        authorized: authorizedHostRoots.has(matched.id),
        available: true,
        readOnly: matched.readOnly,
      },
      observedAtMs: yield* Clock.currentTimeMillis,
    };
  });

  const listDirectory: JocaFicheiros["Service"]["listDirectory"] = Effect.fn(
    "JocaFicheiros.listDirectory",
  )(function* (input, options) {
    const root = yield* resolveAuthorizedRoot(input.rootRef, "list", options);
    const resolved = yield* resolveInsideRoot({
      rootReal: root.realPath,
      relativePath: input.path,
      platform,
      operation: "list",
      allowMissing: false,
      blockGitMetadata: false,
      isAppData,
    });

    const dirStat = yield* Effect.tryPromise({
      try: () => NodeFSP.stat(resolved.realPath),
      catch: (cause) =>
        new JocaFilesError({
          cause,
          reason: "not-found",
          operation: "list",
          path: resolved.relativePath,
          detail: `Folder '${resolved.relativePath || root.label}' could not be read.`,
        }),
    });
    if (!dirStat.isDirectory()) {
      return yield* new JocaFilesError({
        reason: "not-directory",
        operation: "list",
        path: resolved.relativePath,
        detail: `'${resolved.relativePath}' is not a folder.`,
      });
    }

    const direntsOpt = yield* Effect.tryPromise({
      try: () => NodeFSP.readdir(resolved.realPath, { withFileTypes: true }),
      catch: (cause) =>
        new JocaFilesError({
          cause,
          reason: "io",
          operation: "list",
          path: resolved.relativePath,
          detail: `Failed to read folder '${resolved.relativePath || root.label}'.`,
        }),
    }).pipe(Effect.timeoutOption(LIST_TIMEOUT));

    if (Option.isNone(direntsOpt)) {
      return yield* new JocaFilesError({
        reason: "timeout",
        operation: "list",
        path: resolved.relativePath,
        detail: `Reading folder '${resolved.relativePath || root.label}' timed out.`,
      });
    }

    const includeHidden = input.includeHidden ?? false;
    const rawFilter = input.filter?.trim() ?? "";
    const foldedFilter = rawFilter.length > 0 ? foldForFilter(rawFilter) : "";
    const sortBy = input.sortBy ?? "name";
    const sortDir = input.sortDir ?? "asc";
    const dirSign = sortDir === "asc" ? 1 : -1;
    const offset = Math.max(0, input.offset ?? 0);
    const limit = Math.min(
      JOCA_FILES_PAGE_LIMIT_MAX,
      Math.max(1, input.limit ?? JOCA_FILES_PAGE_LIMIT_DEFAULT),
    );

    // Filter by visibility and name before touching per-entry stats.
    const candidates = direntsOpt.value.filter((dirent) => {
      if (!includeHidden && dirent.name.startsWith(".")) return false;
      if (foldedFilter.length > 0 && !foldForFilter(dirent.name).includes(foldedFilter)) {
        return false;
      }
      return true;
    });

    const totalCount = candidates.length;

    const buildEntry = async (
      dirent: (typeof candidates)[number],
    ): Promise<JocaFileEntry | null> => {
      const entryFull = NodePath.join(resolved.realPath, dirent.name);
      const relPath =
        resolved.relativePath === "" ? dirent.name : `${resolved.relativePath}/${dirent.name}`;
      const hidden = dirent.name.startsWith(".");
      const targetReal = dirent.isSymbolicLink()
        ? await realpathWithFallback(entryFull).catch(() => null)
        : entryFull;
      if (targetReal !== null && isInAppData(targetReal)) {
        return {
          name: dirent.name,
          path: relPath,
          kind: "directory",
          sizeBytes: null,
          modifiedAtMs: null,
          extension: "",
          thumbnailKind: "none",
          hidden,
          appData: true,
        };
      }

      if (dirent.isSymbolicLink()) {
        if (targetReal === null) {
          return {
            name: dirent.name,
            path: relPath,
            kind: "symlink",
            sizeBytes: null,
            modifiedAtMs: null,
            extension: extensionOf(dirent.name),
            thumbnailKind: "none",
            hidden,
            symlinkTargetKind: "broken",
          };
        }
        const inside = isWithinCanonicalRoot(root.realPath, targetReal, platform);
        if (!inside) {
          return {
            name: dirent.name,
            path: relPath,
            kind: "symlink",
            sizeBytes: null,
            modifiedAtMs: null,
            extension: extensionOf(dirent.name),
            thumbnailKind: "none",
            hidden,
            symlinkTargetKind: "outside",
          };
        }
        const stat = await NodeFSP.stat(targetReal).catch(() => null);
        const isDir = stat?.isDirectory() ?? false;
        const isFile = stat?.isFile() ?? false;
        return {
          name: dirent.name,
          path: relPath,
          kind: isDir ? "directory" : isFile ? "file" : "symlink",
          sizeBytes: isFile && stat ? Math.max(0, Math.trunc(stat.size)) : null,
          modifiedAtMs: stat && Number.isFinite(stat.mtimeMs) ? Math.trunc(stat.mtimeMs) : null,
          extension: isDir ? "" : extensionOf(dirent.name),
          thumbnailKind: isFile ? classifyThumbnailKind(dirent.name) : "none",
          hidden,
          symlinkTargetKind: isDir ? "directory" : isFile ? "file" : "broken",
        };
      }

      const stat = await NodeFSP.lstat(entryFull).catch(() => null);
      const kind = dirent.isDirectory()
        ? "directory"
        : dirent.isFile()
          ? "file"
          : stat?.isDirectory()
            ? "directory"
            : stat?.isFile()
              ? "file"
              : "other";
      const extension = kind === "directory" ? "" : extensionOf(dirent.name);
      return {
        name: dirent.name,
        path: relPath,
        kind,
        sizeBytes: kind === "file" && stat ? Math.max(0, Math.trunc(stat.size)) : null,
        modifiedAtMs: stat && Number.isFinite(stat.mtimeMs) ? Math.trunc(stat.mtimeMs) : null,
        extension,
        thumbnailKind: kind === "file" ? classifyThumbnailKind(dirent.name) : "none",
        hidden,
      };
    };

    const buildEntriesBatched = async (
      slice: ReadonlyArray<(typeof candidates)[number]>,
      signal: AbortSignal,
    ): Promise<JocaFileEntry[]> => {
      const out: Array<JocaFileEntry> = [];
      for (let idx = 0; idx < slice.length; idx += STAT_BATCH_SIZE) {
        signal.throwIfAborted();
        const batch = slice.slice(idx, idx + STAT_BATCH_SIZE);
        const built = await Promise.all(batch.map(buildEntry));
        for (const item of built) {
          if (item !== null) out.push(item);
        }
      }
      return out;
    };

    const readEntries = (dirents: typeof candidates) =>
      Effect.tryPromise({
        try: (signal) => buildEntriesBatched(dirents, signal),
        catch: (cause) =>
          new JocaFilesError({
            cause,
            reason: "io",
            operation: "list",
            path: resolved.relativePath,
            detail: "Failed to read file metadata.",
          }),
      });

    // Names and types come with the folder itself, so only the page's items are read from disk.
    const readSortedByName = Effect.fn("JocaFicheiros.readSortedByName")(function* (
      byKind: boolean,
      sign: number,
    ) {
      const useFastCompare = candidates.length > FAST_SORT_THRESHOLD;
      const keyed = candidates.map((dirent) => ({
        dirent,
        rank: dirent.isDirectory() ? 0 : 1,
        extension: byKind && !dirent.isDirectory() ? extensionOf(dirent.name) : "",
        folded: useFastCompare ? dirent.name.toLowerCase() : "",
      }));
      keyed.sort((left, right) => {
        if (left.rank !== right.rank) return left.rank - right.rank;
        if (left.extension !== right.extension) {
          return (left.extension < right.extension ? -1 : 1) * sign;
        }
        const byName = useFastCompare
          ? left.folded < right.folded
            ? -1
            : left.folded > right.folded
              ? 1
              : 0
          : collator.compare(left.dirent.name, right.dirent.name);
        return byKind ? byName : byName * sign;
      });
      const page = keyed.slice(offset, offset + limit).map(({ dirent }) => dirent);
      const built = yield* readEntries(page).pipe(Effect.timeoutOption(LIST_TIMEOUT));
      if (Option.isSome(built)) return built.value;
      return yield* new JocaFilesError({
        reason: "timeout",
        operation: "list",
        path: resolved.relativePath,
        detail: "Reading file metadata timed out.",
      });
    });

    let pageEntries: ReadonlyArray<JocaFileEntry>;
    let sortedBy: "name" | undefined;

    if (sortBy === "name" || sortBy === "kind") {
      pageEntries = yield* readSortedByName(sortBy === "kind", dirSign);
    } else {
      // Every item has to be read. Interrupting the request or running out of time stops the loop.
      const all = yield* sortLocks
        .withLock(resolved.realPath, readEntries(candidates))
        .pipe(Effect.timeoutOption(configOptions?.sortTimeout ?? SORT_TIMEOUT));
      if (Option.isNone(all)) {
        sortedBy = "name";
        pageEntries = yield* readSortedByName(false, 1);
      } else {
        const valueOf = (entry: JocaFileEntry) =>
          (sortBy === "size" ? entry.sizeBytes : entry.modifiedAtMs) ?? -1;
        pageEntries = all.value
          .toSorted((left, right) => {
            const leftDir = left.kind === "directory" ? 0 : 1;
            const rightDir = right.kind === "directory" ? 0 : 1;
            if (leftDir !== rightDir) return leftDir - rightDir;
            const diff = valueOf(left) - valueOf(right);
            return diff !== 0 ? diff * dirSign : collator.compare(left.name, right.name);
          })
          .slice(offset, offset + limit);
      }
    }

    const parentPath =
      resolved.segments.length === 0 ? null : resolved.segments.slice(0, -1).join("/");

    return {
      rootRef: input.rootRef,
      rootLabel: root.label,
      path: resolved.relativePath,
      displayPath: formatDisplayPath(root.displayPath, resolved.segments, platform),
      parentPath,
      breadcrumbs: buildBreadcrumbs(root.label, resolved.segments),
      entries: pageEntries,
      totalCount,
      ...(sortedBy === undefined ? {} : { sortedBy }),
      offset,
      limit,
      hasMore: offset + pageEntries.length < totalCount,
      observedAtMs: yield* Clock.currentTimeMillis,
    };
  });

  const applyChange: JocaFicheiros["Service"]["change"] = Effect.fn("JocaFicheiros.change")(
    function* (input, options) {
      const sourceRoot = yield* resolveAuthorizedRoot(
        input.sourceRef.rootRef,
        input.operation,
        options,
      );
      if (sourceRoot.readOnly && input.operation !== "copy") {
        return yield* new JocaFilesError({
          reason: "read-only",
          operation: input.operation,
          path: input.sourceRef.path,
          detail: "This location is read-only.",
        });
      }

      // An agent or another program can swap a folder for a link after the path was resolved.
      const confirmFolder = async (item: ResolvedRootPath) => {
        await options?.beforeWrite?.();
        const refused = await refusedByRestore(item.place);
        if (refused !== null) {
          throw new JocaFilesError({
            reason: "app-data",
            operation: input.operation,
            path: item.relativePath,
            detail: refused,
          });
        }
        const folder = NodePath.dirname(item.place);
        if (isSamePath(await realpathWithFallback(folder), folder, platform)) return;
        throw new JocaFilesError({
          reason: "path-escape",
          operation: input.operation,
          path: item.relativePath,
          detail: "The folder changed place meanwhile.",
        });
      };
      const failedOn = (item: ResolvedRootPath, detail: string) => (cause: unknown) => {
        if (isJocaFilesError(cause)) return cause;
        const code = (cause as NodeJS.ErrnoException).code;
        if (code === "ENAMETOOLONG") return nameTooLong(input.operation, item.relativePath);
        return new JocaFilesError({
          reason: code === "EEXIST" || code === "ENOTEMPTY" ? "conflict" : "io",
          operation: input.operation,
          path: item.relativePath,
          detail,
          cause,
        });
      };

      // Checking that a name is free and taking it is one step for everyone writing to that name.
      const claimName = <A>(
        targetPath: string,
        targetName: string,
        take: Effect.Effect<A, JocaFilesError>,
        mayReplaceItself = false,
      ) =>
        mutationLocks.withLock(
          targetPath.toLowerCase(),
          Effect.gen(function* () {
            const taken = Effect.tryPromise({
              try: () => pathExistsLstat(targetPath),
              catch: (cause) =>
                new JocaFilesError({
                  reason: "io",
                  operation: input.operation,
                  path: targetName,
                  detail: `Could not check whether '${targetName}' already exists.`,
                  cause,
                }),
            });
            if (!mayReplaceItself && (yield* taken)) {
              return yield* new JocaFilesError({
                reason: "conflict",
                operation: input.operation,
                path: targetName,
                detail: `An item named '${targetName}' already exists here.`,
              });
            }
            return yield* take;
          }),
        );

      if (input.operation === "createFolder" || input.operation === "createFile") {
        const name = yield* validateEntryName(input.newName ?? "", platform, input.operation);
        const parent = yield* resolveInsideRoot({
          rootReal: sourceRoot.realPath,
          relativePath: input.sourceRef.path,
          platform,
          operation: input.operation,
          allowMissing: false,
          blockGitMetadata: true,
          isAppData,
        });
        const targetRel = parent.relativePath ? `${parent.relativePath}/${name}` : name;
        const target = yield* resolveInsideRoot({
          rootReal: sourceRoot.realPath,
          relativePath: targetRel,
          platform,
          operation: input.operation,
          allowMissing: true,
          blockGitMetadata: true,
          isAppData,
        });

        yield* claimName(
          target.place,
          name,
          Effect.tryPromise({
            try: async () => {
              await confirmFolder(target);
              if (input.operation === "createFolder") await NodeFSP.mkdir(target.place);
              else await (await NodeFSP.open(target.place, "wx")).close();
            },
            catch: failedOn(target, `Could not create '${name}'.`),
          }),
        );

        return {
          operation: input.operation,
          requestId: input.requestId,
          sourcePath: parent.relativePath,
          destinationPath: target.relativePath,
          observedAtMs: yield* Clock.currentTimeMillis,
        } satisfies JocaFilesChangeResult;
      }

      const source = yield* resolveInsideRoot({
        rootReal: sourceRoot.realPath,
        relativePath: input.sourceRef.path,
        platform,
        operation: input.operation,
        allowMissing: false,
        blockGitMetadata: true,
        isAppData,
      });

      if (source.segments.length === 0) {
        return yield* new JocaFilesError({
          reason: "path-escape",
          operation: input.operation,
          path: "",
          detail: "Cannot modify or delete the root folder itself.",
        });
      }
      if (touchesAppData(source.realPath)) {
        return yield* new JocaFilesError({
          reason: "app-data",
          operation: input.operation,
          path: source.relativePath,
          detail: "This folder holds the app's own data and cannot be changed here.",
        });
      }

      if (input.operation === "rename") {
        const newName = yield* validateEntryName(input.newName ?? "", platform, "rename");
        const parentSegments = source.segments.slice(0, -1);
        const targetRel =
          parentSegments.length === 0 ? newName : `${parentSegments.join("/")}/${newName}`;
        const target = yield* resolveInsideRoot({
          rootReal: sourceRoot.realPath,
          relativePath: targetRel,
          platform,
          operation: "rename",
          allowMissing: true,
          blockGitMetadata: true,
          isAppData,
        });

        if (source.place === target.place) {
          return {
            operation: "rename",
            requestId: input.requestId,
            sourcePath: source.relativePath,
            destinationPath: target.relativePath,
            observedAtMs: yield* Clock.currentTimeMillis,
          } satisfies JocaFilesChangeResult;
        }

        const sameItem =
          isCaseOnlyRename(source.place, target.place) &&
          (yield* Effect.promise(() => isSameItem(source.place, target.place).catch(() => false)));
        yield* claimName(
          target.place,
          newName,
          Effect.tryPromise({
            try: async () => {
              await confirmFolder(source);
              if (sameItem) await NodeFSP.rename(source.place, target.place);
              else await moveNoReplace(source.place, target.place, platform);
            },
            catch: failedOn(source, `Could not rename '${source.relativePath}' to '${newName}'.`),
          }),
          sameItem,
        );

        return {
          operation: "rename",
          requestId: input.requestId,
          sourcePath: source.relativePath,
          destinationPath: target.relativePath,
          observedAtMs: yield* Clock.currentTimeMillis,
        } satisfies JocaFilesChangeResult;
      }

      if (input.operation === "trash") {
        if (input.confirm !== true) {
          return yield* new JocaFilesError({
            reason: "confirmation-required",
            operation: "trash",
            path: source.relativePath,
            detail: "Explicit confirmation is required before moving an item to the Recycle Bin.",
          });
        }

        yield* Effect.tryPromise({
          try: () => confirmFolder(source),
          catch: failedOn(source, `Could not find '${source.relativePath}'.`),
        });
        const trashMethod = yield* moveToOsTrash({
          absolutePath: source.place,
          displayPath: source.relativePath,
        });

        return {
          operation: "trash",
          requestId: input.requestId,
          sourcePath: source.relativePath,
          destinationPath: null,
          trashed: true,
          trashMethod,
          observedAtMs: yield* Clock.currentTimeMillis,
        } satisfies JocaFilesChangeResult;
      }

      // copy or move
      if (input.destinationRef === undefined) {
        return yield* new JocaFilesError({
          reason: "invalid-name",
          operation: input.operation,
          path: source.relativePath,
          detail: `Destination is required for '${input.operation}'.`,
        });
      }

      const destRoot = yield* resolveAuthorizedRoot(
        input.destinationRef.rootRef,
        input.operation,
        options,
      );
      if (destRoot.readOnly) {
        return yield* new JocaFilesError({
          reason: "read-only",
          operation: input.operation,
          path: input.destinationRef.path,
          detail: "Destination location is read-only.",
        });
      }

      const destDir = yield* resolveInsideRoot({
        rootReal: destRoot.realPath,
        relativePath: input.destinationRef.path,
        platform,
        operation: input.operation,
        allowMissing: false,
        blockGitMetadata: true,
        isAppData,
      });

      const destDirStat = yield* Effect.tryPromise({
        try: () => NodeFSP.stat(destDir.realPath),
        catch: (cause) =>
          new JocaFilesError({
            cause,
            reason: "not-found",
            operation: input.operation,
            path: destDir.relativePath,
            detail: "Destination folder does not exist.",
          }),
      });
      if (!destDirStat.isDirectory()) {
        return yield* new JocaFilesError({
          reason: "not-directory",
          operation: input.operation,
          path: destDir.relativePath,
          detail: "Destination must be a folder.",
        });
      }

      const sourceStat = yield* Effect.tryPromise({
        try: () => NodeFSP.stat(source.realPath),
        catch: (cause) =>
          new JocaFilesError({
            cause,
            reason: "not-found",
            operation: input.operation,
            path: source.relativePath,
            detail: `Item '${source.relativePath}' was not found.`,
          }),
      });

      const baseName =
        input.newName !== undefined
          ? yield* validateEntryName(input.newName, platform, input.operation)
          : source.segments.at(-1)!;

      // Prevent copying or moving a directory into itself or one of its descendants.
      if (
        sourceStat.isDirectory() &&
        isWithinCanonicalRoot(source.realPath, destDir.realPath, platform)
      ) {
        return yield* new JocaFilesError({
          reason: "into-itself",
          operation: input.operation,
          path: destDir.relativePath,
          detail: "Cannot copy or move a folder into itself.",
        });
      }

      const conflictPolicy = input.conflictPolicy ?? "fail";
      const finalName =
        input.operation === "copy" && conflictPolicy === "autoRename"
          ? yield* Effect.tryPromise({
              try: () =>
                allocateNonCollidingName(
                  destDir.realPath,
                  baseName,
                  sourceStat.isDirectory(),
                  platform,
                  input.copyWord,
                ),
              catch: (cause) =>
                isJocaFilesError(cause)
                  ? cause
                  : (cause as NodeJS.ErrnoException).code === "ENAMETOOLONG"
                    ? nameTooLong("copy", baseName)
                    : new JocaFilesError({
                        reason: "conflict",
                        operation: "copy",
                        path: baseName,
                        detail: `Could not allocate a unique copy name for '${baseName}'.`,
                      }),
            })
          : baseName;

      const targetRel = destDir.relativePath ? `${destDir.relativePath}/${finalName}` : finalName;
      const target = yield* resolveInsideRoot({
        rootReal: destRoot.realPath,
        relativePath: targetRel,
        platform,
        operation: input.operation,
        allowMissing: true,
        blockGitMetadata: true,
        isAppData,
      });

      if (input.operation === "move" && isSamePath(source.place, target.place, platform)) {
        return {
          operation: "move",
          requestId: input.requestId,
          sourcePath: source.relativePath,
          destinationPath: target.relativePath,
          crossDeviceMove: false,
          observedAtMs: yield* Clock.currentTimeMillis,
        } satisfies JocaFilesChangeResult;
      }

      const placement = {
        sourcePath: source.place,
        destPath: target.place,
        sourceRootReal: sourceRoot.realPath,
        platform,
        isForbidden: touchesAppData,
        confirmDestination: () => confirmFolder(target),
      };
      const transferFailed = failedOn(
        source,
        `Could not ${input.operation} '${source.relativePath}'.`,
      );
      const startedAt = yield* Clock.currentTimeMillis;

      if (input.operation === "copy") {
        yield* claimName(
          target.place,
          finalName,
          Effect.tryPromise({
            try: async () => {
              await confirmFolder(source);
              await copyIntoPlace(placement, startedAt);
            },
            catch: transferFailed,
          }),
        );

        return {
          operation: "copy",
          requestId: input.requestId,
          sourcePath: source.relativePath,
          destinationPath: target.relativePath,
          observedAtMs: yield* Clock.currentTimeMillis,
        } satisfies JocaFilesChangeResult;
      }

      const crossDeviceMove = yield* claimName(
        target.place,
        finalName,
        Effect.tryPromise({
          try: async (): Promise<boolean> => {
            await confirmFolder(source);
            await confirmFolder(target);
            if (!options?.forceCrossDeviceMove) {
              try {
                await moveNoReplace(source.place, target.place, platform);
                return false;
              } catch (error) {
                if ((error as NodeJS.ErrnoException).code !== "EXDEV") throw error;
              }
            }
            // Another disk: the original goes only after the whole copy is in place.
            const before = await snapshot(source.place);
            await copyIntoPlace(placement, startedAt);
            await confirmFolder(source);
            const left = await removeCopiedOriginal({
              path: source.place,
              copyPath: target.place,
              before,
              platform,
            }).catch((cause: unknown) => {
              const { code } = cause as NodeJS.ErrnoException;
              // Windows gives the same answer for an open file and for a missing permission.
              const denied =
                platform !== "win32" && (code === "EACCES" || code === "EPERM" || code === "EROFS");
              throw new JocaFilesError({
                reason: denied ? "source-denied" : "source-kept",
                operation: "move",
                path: source.relativePath,
                detail: `Copied '${source.relativePath}', but the original could not be removed.`,
                cause,
              });
            });
            if (left === "removed") return true;
            const shown = (displayPath: string, item: ResolvedRootPath, path: string) =>
              formatDisplayPath(
                displayPath,
                [...item.segments.slice(0, -1), NodePath.basename(path)],
                platform,
              );
            throw new JocaFilesError({
              reason: left.reason,
              operation: "move",
              path: source.relativePath,
              detail:
                left.reason === "source-changed"
                  ? `'${source.relativePath}' changed while it was copied, so it was kept.`
                  : `Copied '${source.relativePath}', but only part of the original could be removed.`,
              kept: {
                original: shown(sourceRoot.displayPath, source, left.original),
                copy: shown(destRoot.displayPath, target, left.copy),
              },
            });
          },
          catch: transferFailed,
        }),
      );

      return {
        operation: "move",
        requestId: input.requestId,
        sourcePath: source.relativePath,
        destinationPath: target.relativePath,
        crossDeviceMove,
        observedAtMs: yield* Clock.currentTimeMillis,
      } satisfies JocaFilesChangeResult;
    },
  );

  // Two copies into one folder must not choose the same free name.
  const change: JocaFicheiros["Service"]["change"] = (input, options) =>
    input.operation === "copy" && input.conflictPolicy === "autoRename"
      ? mutationLocks.withLock(
          `copies:${JSON.stringify(input.destinationRef)}`,
          applyChange(input, options),
        )
      : applyChange(input, options);

  const getThumbnail: JocaFicheiros["Service"]["getThumbnail"] = Effect.fn(
    "JocaFicheiros.getThumbnail",
  )(function* (input, options) {
    const root = yield* resolveAuthorizedRoot(input.rootRef, "thumbnail", options);
    const resolved = yield* resolveInsideRoot({
      rootReal: root.realPath,
      relativePath: input.path,
      platform,
      operation: "thumbnail",
      allowMissing: false,
      blockGitMetadata: false,
      isAppData,
    });
    return yield* thumbnails.generate({
      canonicalPath: resolved.realPath,
      relativePath: resolved.relativePath,
      maxSize: input.maxSize ?? 192,
    });
  });

  return JocaFicheiros.of({
    listRoots,
    authorizeRoot,
    listDirectory,
    change,
    getThumbnail,
  });
});

const make = makeWithOptions();
export const layer = Layer.effect(JocaFicheiros, make).pipe(Layer.provide(ProcessRunner.layer));
