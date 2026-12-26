// oxlint-disable effecttsgo/node-builtin-import -- containment checks require Node realpath/lstat fallback semantics for Windows/FUSE symlinks
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import { isNetworkPath, isWindowsAbsolutePath } from "@t3tools/shared/path";
import * as Effect from "effect/Effect";

import { JocaFilesError, type JocaFileThumbnailKind } from "@t3tools/contracts";

// NTFS reaches `.git` through trailing dots/spaces, stream suffixes and 8.3 short names.
const isGitMetadataSegment = (segment: string): boolean => {
  const base = (segment.split(":")[0] ?? "").replace(/[. ]+$/, "").toUpperCase();
  return base === ".GIT" || base === "GIT~1";
};

const WINDOWS_RESERVED_BASENAMES = new Set([
  "CON",
  "PRN",
  "AUX",
  "NUL",
  "COM1",
  "COM2",
  "COM3",
  "COM4",
  "COM5",
  "COM6",
  "COM7",
  "COM8",
  "COM9",
  "LPT1",
  "LPT2",
  "LPT3",
  "LPT4",
  "LPT5",
  "LPT6",
  "LPT7",
  "LPT8",
  "LPT9",
]);

const IMAGE_EXTENSIONS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".gif",
  ".bmp",
  ".avif",
  ".ico",
  ".svg",
]);

const VIDEO_EXTENSIONS = new Set([".mp4", ".webm", ".mov", ".m4v", ".mkv", ".avi", ".ogv"]);

export function classifyThumbnailKind(name: string): JocaFileThumbnailKind {
  const ext = NodePath.extname(name).toLowerCase();
  if (ext === ".pdf") return "pdf";
  if (IMAGE_EXTENSIONS.has(ext)) return "image";
  if (VIDEO_EXTENSIONS.has(ext)) return "video";
  return "none";
}

export function realpathWithFallback(target: string): Promise<string> {
  return NodeFSP.realpath(target).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") throw error;
    return new Promise<string>((resolve, reject) =>
      NodeFS.realpath(target, (cause, resolved) => (cause ? reject(cause) : resolve(resolved))),
    );
  });
}

function normalizeComparisonPath(value: string, platform: NodeJS.Platform): string {
  const resolved =
    platform === "win32" ? NodePath.win32.resolve(value) : NodePath.posix.resolve(value);
  if (platform === "win32") {
    const trimmed =
      resolved.length > 3 && resolved.endsWith("\\") ? resolved.slice(0, -1) : resolved;
    return trimmed.toLowerCase();
  }
  return resolved.length > 1 && resolved.endsWith("/") ? resolved.slice(0, -1) : resolved;
}

export function isWithinCanonicalRoot(
  rootReal: string,
  candidateReal: string,
  platform: NodeJS.Platform,
): boolean {
  const pathMod = platform === "win32" ? NodePath.win32 : NodePath.posix;
  const rootCmp = normalizeComparisonPath(rootReal, platform);
  const candidateCmp = normalizeComparisonPath(candidateReal, platform);
  if (rootCmp === candidateCmp) return true;
  const relative = pathMod.relative(rootCmp, candidateCmp);
  return (
    relative !== "" &&
    relative !== ".." &&
    !relative.startsWith(`..${pathMod.sep}`) &&
    !pathMod.isAbsolute(relative)
  );
}

export function isSamePath(left: string, right: string, platform: NodeJS.Platform): boolean {
  return normalizeComparisonPath(left, platform) === normalizeComparisonPath(right, platform);
}

export function isCaseOnlyRename(sourcePath: string, destinationPath: string): boolean {
  return (
    sourcePath !== destinationPath && sourcePath.toLowerCase() === destinationPath.toLowerCase()
  );
}

const MAX_NAME_LENGTH = 255;

export const nameTooLong = (operation: string, path: string) =>
  new JocaFilesError({
    reason: "name-too-long",
    operation,
    path: path.slice(0, 4096),
    detail: "This name is too long for the disk.",
  });

export function validateEntryName(
  name: string,
  platform: NodeJS.Platform,
  operation: string,
): Effect.Effect<string, JocaFilesError> {
  const invalid = (detail: string) =>
    Effect.fail(new JocaFilesError({ reason: "invalid-name", operation, path: name, detail }));

  if (name.length > MAX_NAME_LENGTH) return Effect.fail(nameTooLong(operation, name));
  if (name.length === 0 || name.trim().length === 0) {
    return invalid("File or folder name cannot be empty.");
  }
  if (name === "." || name === "..") {
    return invalid("File or folder name cannot be '.' or '..'.");
  }
  if (/[\u0000-\u001f]/.test(name)) {
    return invalid("File or folder name contains invalid control characters.");
  }
  if (name.includes("/") || name.includes("\\")) {
    return invalid("File or folder name cannot contain path separators.");
  }
  if (isGitMetadataSegment(name)) {
    return invalid("Modifying Git metadata entries is not allowed.");
  }
  if (platform === "win32") {
    if (/[<>:"|?*]/.test(name)) {
      return invalid("File or folder name contains characters not allowed on Windows.");
    }
    if (name.endsWith(".") || name.endsWith(" ")) {
      return invalid("File or folder name cannot end with a dot or space on Windows.");
    }
    const baseName = (name.split(".")[0] ?? "").toUpperCase();
    if (WINDOWS_RESERVED_BASENAMES.has(baseName)) {
      return invalid(`'${name}' is a reserved Windows device name.`);
    }
  }
  return Effect.succeed(name);
}

function parseRelativeSegments(
  relativePath: string,
  platform: NodeJS.Platform,
  operation: string,
  options?: { readonly blockGitMetadata?: boolean },
): Effect.Effect<ReadonlyArray<string>, JocaFilesError> {
  const escape = (detail: string) =>
    Effect.fail(
      new JocaFilesError({ reason: "path-escape", operation, path: relativePath, detail }),
    );

  if (relativePath.includes("\0")) {
    return escape("Path contains a NUL byte.");
  }
  // Elsewhere `\` and `C:` are part of a file's name.
  if (
    relativePath.startsWith("/") ||
    (platform === "win32" &&
      (relativePath.startsWith("\\") ||
        isWindowsAbsolutePath(relativePath) ||
        isNetworkPath(relativePath)))
  ) {
    return escape("Path must be relative to the authorized root.");
  }
  const normalized = (
    platform === "win32" ? relativePath.replaceAll("\\", "/") : relativePath
  ).replace(/^\/+|\/+$/g, "");
  if (normalized === "") {
    return Effect.succeed([]);
  }
  const segments = normalized.split("/");
  for (const segment of segments) {
    if (segment === "" || segment === "." || segment === "..") {
      return escape(`Path segment '${segment || "/"}' is not allowed.`);
    }
    if (options?.blockGitMetadata && isGitMetadataSegment(segment)) {
      return escape("Paths inside Git metadata folders are protected.");
    }
    if (platform === "win32" && /[<>:"|?*]/.test(segment)) {
      return Effect.fail(
        new JocaFilesError({
          reason: "invalid-name",
          operation,
          path: relativePath,
          detail: "Path contains characters not allowed on Windows.",
        }),
      );
    }
  }
  return Effect.succeed(segments);
}

export interface ResolvedRootPath {
  readonly relativePath: string;
  readonly segments: ReadonlyArray<string>;
  readonly realPath: string;
  /** The item itself in its real folder. Unlike `realPath`, a link here is not followed. */
  readonly place: string;
  readonly exists: boolean;
}

/**
 * Resolves a relative path inside a canonical root, rejecting `..` traversal, symlinks/junctions
 * pointing outside the root (including intermediate and dangling links), network share escapes,
 * Git metadata (when writing), and the app's own data.
 */
export const resolveInsideRoot = Effect.fn("JocaFicheiros.resolveInsideRoot")(function* (input: {
  readonly rootReal: string;
  readonly relativePath: string;
  readonly platform: NodeJS.Platform;
  readonly operation: string;
  readonly allowMissing: boolean;
  readonly blockGitMetadata: boolean;
  readonly isAppData: (realPath: string) => Effect.Effect<boolean>;
}) {
  const segments = yield* parseRelativeSegments(
    input.relativePath,
    input.platform,
    input.operation,
    {
      blockGitMetadata: input.blockGitMetadata,
    },
  );
  const relativePath = segments.join("/");
  const lexicalPath =
    segments.length === 0 ? input.rootReal : NodePath.join(input.rootReal, ...segments);

  if (!isWithinCanonicalRoot(input.rootReal, lexicalPath, input.platform)) {
    return yield* new JocaFilesError({
      reason: "path-escape",
      operation: input.operation,
      path: relativePath,
      detail: "Requested path escapes the authorized root.",
    });
  }

  const rootIsNetwork = isNetworkPath(input.rootReal);

  // Check every existing ancestor and the target itself so intermediate symlinks and dangling
  // symlinks cannot escape the root.
  const resolution = yield* Effect.tryPromise({
    try: async (): Promise<Pick<ResolvedRootPath, "realPath" | "place" | "exists"> | "escape"> => {
      let current = input.rootReal;
      let folder = input.rootReal;
      for (let index = 0; index < segments.length; index++) {
        current = NodePath.join(current, segments[index]!);
        try {
          const resolvedCurrent = await realpathWithFallback(current);
          if (!isWithinCanonicalRoot(input.rootReal, resolvedCurrent, input.platform)) {
            return "escape";
          }
          if (!rootIsNetwork && isNetworkPath(resolvedCurrent)) {
            return "escape";
          }
          if (index === segments.length - 1) {
            const place = NodePath.join(folder, segments[index]!);
            return { realPath: resolvedCurrent, place, exists: true };
          }
          folder = resolvedCurrent;
        } catch (error) {
          const code = (error as NodeJS.ErrnoException).code;
          if (code !== "ENOENT" && code !== "ENOTDIR") {
            throw error;
          }
          // Check lstat: if the entry exists but realpath returned ENOENT, it is a dangling link.
          const lstatInfo = await NodeFSP.lstat(current).catch(
            (lstatErr: NodeJS.ErrnoException) => {
              if (lstatErr.code === "ENOENT" || lstatErr.code === "ENOTDIR") return null;
              throw lstatErr;
            },
          );
          if (lstatInfo !== null) {
            // Dangling symlink or unresolvable junction: never follow or write through it.
            return "escape";
          }
          if (!input.allowMissing) {
            const notFound = new Error(`Path not found: ${relativePath}`) as NodeJS.ErrnoException;
            notFound.code = "ENOENT";
            throw notFound;
          }
          const parentReal =
            index === 0 ? input.rootReal : await realpathWithFallback(NodePath.dirname(current));
          if (!isWithinCanonicalRoot(input.rootReal, parentReal, input.platform)) {
            return "escape";
          }
          const remaining = segments.slice(index);
          const candidateReal = NodePath.join(parentReal, ...remaining);
          if (!isWithinCanonicalRoot(input.rootReal, candidateReal, input.platform)) {
            return "escape";
          }
          return { realPath: candidateReal, place: candidateReal, exists: false };
        }
      }
      return { realPath: input.rootReal, place: input.rootReal, exists: true };
    },
    catch: (cause) => {
      const code = (cause as NodeJS.ErrnoException | undefined)?.code;
      if (code === "ENOENT" || code === "ENOTDIR") {
        return new JocaFilesError({
          reason: "not-found",
          operation: input.operation,
          path: relativePath,
          detail: `Path '${relativePath || "."}' was not found.`,
        });
      }
      if (code === "ENAMETOOLONG") return nameTooLong(input.operation, relativePath);
      return new JocaFilesError({
        reason: "io",
        operation: input.operation,
        path: relativePath,
        detail: `Failed to inspect path '${relativePath || "."}'.`,
      });
    },
  });

  if (resolution === "escape") {
    return yield* new JocaFilesError({
      reason: "path-escape",
      operation: input.operation,
      path: relativePath,
      detail: "Path resolves outside the authorized root.",
    });
  }

  // A link inside the root can lead to `.git` under another name.
  if (
    input.blockGitMetadata &&
    NodePath.relative(input.rootReal, resolution.realPath)
      .split(NodePath.sep)
      .some(isGitMetadataSegment)
  ) {
    return yield* new JocaFilesError({
      reason: "path-escape",
      operation: input.operation,
      path: relativePath,
      detail: "Paths inside Git metadata folders are protected.",
    });
  }

  if (yield* input.isAppData(resolution.realPath)) {
    return yield* new JocaFilesError({
      reason: "app-data",
      operation: input.operation,
      path: relativePath,
      detail: "The app's own data is not available in the file explorer.",
    });
  }

  return {
    relativePath,
    segments,
    ...resolution,
  } satisfies ResolvedRootPath;
});
