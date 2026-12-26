import * as Schema from "effect/Schema";

import { NonBlankString, NonNegativeInt, TrimmedNonEmptyString } from "./baseSchemas.ts";

const JOCA_FILES_PATH_MAX_LENGTH = 4096;
const JOCA_FILES_NAME_MAX_LENGTH = 255;
export const JOCA_FILES_PAGE_LIMIT_DEFAULT = 200;
export const JOCA_FILES_PAGE_LIMIT_MAX = 1000;
const JOCA_FILES_THUMBNAIL_MAX_SIZE = 512;

export const JocaFilesViewMode = Schema.Literals(["icons", "list", "tree"]);
export type JocaFilesViewMode = typeof JocaFilesViewMode.Type;

export const JocaFilesSortBy = Schema.Literals(["name", "modifiedAt", "size", "kind"]);
export type JocaFilesSortBy = typeof JocaFilesSortBy.Type;

export const JocaFilesSortDir = Schema.Literals(["asc", "desc"]);
export type JocaFilesSortDir = typeof JocaFilesSortDir.Type;

export const JocaFileRootKind = Schema.Literals(["project", "place", "drive", "virtual"]);
export type JocaFileRootKind = typeof JocaFileRootKind.Type;

export const JocaFilePlaceId = Schema.Literals(["desktop", "downloads", "documents"]);
export type JocaFilePlaceId = typeof JocaFilePlaceId.Type;

/**
 * Explicit root boundary. Leaving a project folder requires a dedicated authorized host root
 * (`kind: "host"`), never an arbitrary path outside the project.
 */
export const JocaFileRootRef = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("project"),
    cwd: NonBlankString.check(Schema.isMaxLength(JOCA_FILES_PATH_MAX_LENGTH)),
  }),
  Schema.Struct({
    kind: Schema.Literal("host"),
    rootId: TrimmedNonEmptyString.check(Schema.isMaxLength(JOCA_FILES_PATH_MAX_LENGTH)),
  }),
  Schema.Struct({
    kind: Schema.Literal("virtual"),
    assistantId: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(128))),
  }),
]);
export type JocaFileRootRef = typeof JocaFileRootRef.Type;

export const JocaFileResourceRef = Schema.Struct({
  rootRef: JocaFileRootRef,
  /** Forward-slash relative path inside `rootRef`; empty string means the root itself. */
  path: Schema.String.check(Schema.isMaxLength(JOCA_FILES_PATH_MAX_LENGTH)),
});
export type JocaFileResourceRef = typeof JocaFileResourceRef.Type;

export const JocaFileRootInfo = Schema.Struct({
  id: NonBlankString.check(Schema.isMaxLength(JOCA_FILES_PATH_MAX_LENGTH)),
  kind: JocaFileRootKind,
  rootRef: JocaFileRootRef,
  label: NonBlankString.check(Schema.isMaxLength(255)),
  placeId: Schema.optional(JocaFilePlaceId),
  displayPath: Schema.String.check(Schema.isMaxLength(JOCA_FILES_PATH_MAX_LENGTH)),
  authorized: Schema.Boolean,
  available: Schema.Boolean,
  readOnly: Schema.Boolean,
  /** Set when `kind === "virtual"` and the assistants' computer is not ready yet. */
  unavailableReason: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(200))),
});
export type JocaFileRootInfo = typeof JocaFileRootInfo.Type;

export const JocaFileThumbnailKind = Schema.Literals(["image", "video", "pdf", "none"]);
export type JocaFileThumbnailKind = typeof JocaFileThumbnailKind.Type;

export const JocaFileEntryKind = Schema.Literals(["directory", "file", "symlink", "other"]);
export type JocaFileEntryKind = typeof JocaFileEntryKind.Type;

export const JocaFileEntry = Schema.Struct({
  name: NonBlankString.check(Schema.isMaxLength(JOCA_FILES_NAME_MAX_LENGTH)),
  /** Forward-slash relative path inside the active root. */
  path: NonBlankString.check(Schema.isMaxLength(JOCA_FILES_PATH_MAX_LENGTH)),
  kind: JocaFileEntryKind,
  /** Null for directories or when the filesystem does not report a size. */
  sizeBytes: Schema.NullOr(NonNegativeInt),
  /** Epoch milliseconds; null when unknown. */
  modifiedAtMs: Schema.NullOr(Schema.Number),
  extension: Schema.String.check(Schema.isMaxLength(32)),
  thumbnailKind: JocaFileThumbnailKind,
  hidden: Schema.Boolean,
  ignored: Schema.optional(Schema.Boolean),
  /** The app's own data: shown, but it does not open. */
  appData: Schema.optional(Schema.Literal(true)),
  symlinkTargetKind: Schema.optional(Schema.Literals(["directory", "file", "broken", "outside"])),
});
export type JocaFileEntry = typeof JocaFileEntry.Type;

export const JocaFileBreadcrumb = Schema.Struct({
  label: NonBlankString.check(Schema.isMaxLength(255)),
  path: Schema.String.check(Schema.isMaxLength(JOCA_FILES_PATH_MAX_LENGTH)),
});
export type JocaFileBreadcrumb = typeof JocaFileBreadcrumb.Type;

export const JocaFilesRootsInput = Schema.Struct({
  projectCwd: Schema.optional(NonBlankString.check(Schema.isMaxLength(JOCA_FILES_PATH_MAX_LENGTH))),
  projectLabel: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(128))),
});
export type JocaFilesRootsInput = typeof JocaFilesRootsInput.Type;

export const JocaFilesRootsResult = Schema.Struct({
  platform: Schema.String,
  roots: Schema.Array(JocaFileRootInfo),
  observedAtMs: Schema.Number,
});
export type JocaFilesRootsResult = typeof JocaFilesRootsResult.Type;

export const JocaFilesAuthorizeRootInput = Schema.Struct({
  rootId: TrimmedNonEmptyString.check(Schema.isMaxLength(JOCA_FILES_PATH_MAX_LENGTH)),
  authorized: Schema.Boolean,
});
export type JocaFilesAuthorizeRootInput = typeof JocaFilesAuthorizeRootInput.Type;

export const JocaFilesAuthorizeRootResult = Schema.Struct({
  root: JocaFileRootInfo,
  observedAtMs: Schema.Number,
});
export type JocaFilesAuthorizeRootResult = typeof JocaFilesAuthorizeRootResult.Type;

export const JocaFilesListInput = Schema.Struct({
  rootRef: JocaFileRootRef,
  path: Schema.String.check(Schema.isMaxLength(JOCA_FILES_PATH_MAX_LENGTH)),
  offset: Schema.optional(NonNegativeInt),
  limit: Schema.optional(
    Schema.Int.check(
      Schema.isGreaterThanOrEqualTo(1),
      Schema.isLessThanOrEqualTo(JOCA_FILES_PAGE_LIMIT_MAX),
    ),
  ),
  sortBy: Schema.optional(JocaFilesSortBy),
  sortDir: Schema.optional(JocaFilesSortDir),
  filter: Schema.optional(Schema.String.check(Schema.isMaxLength(256))),
  includeHidden: Schema.optional(Schema.Boolean),
});
export type JocaFilesListInput = typeof JocaFilesListInput.Type;

export const JocaFilesListResult = Schema.Struct({
  rootRef: JocaFileRootRef,
  rootLabel: Schema.String,
  path: Schema.String,
  displayPath: Schema.String,
  parentPath: Schema.NullOr(Schema.String),
  breadcrumbs: Schema.Array(JocaFileBreadcrumb),
  entries: Schema.Array(JocaFileEntry),
  totalCount: NonNegativeInt,
  /** Set when the folder is too big for the order asked for, and came by name instead. */
  sortedBy: Schema.optional(Schema.Literal("name")),
  offset: NonNegativeInt,
  limit: NonNegativeInt,
  hasMore: Schema.Boolean,
  observedAtMs: Schema.Number,
});
export type JocaFilesListResult = typeof JocaFilesListResult.Type;

export const JocaFilesChangeOperation = Schema.Literals([
  "createFolder",
  "createFile",
  "rename",
  "copy",
  "move",
  "trash",
]);
export type JocaFilesChangeOperation = typeof JocaFilesChangeOperation.Type;

export const JocaFilesConflictPolicy = Schema.Literals(["fail", "autoRename"]);
export type JocaFilesConflictPolicy = typeof JocaFilesConflictPolicy.Type;

export const JocaFilesChangeInput = Schema.Struct({
  rootRef: JocaFileRootRef,
  operation: JocaFilesChangeOperation,
  sourceRef: JocaFileResourceRef,
  destinationRef: Schema.optional(JocaFileResourceRef),
  /** Longer than any disk takes, so a name that is too long gets its own answer. */
  newName: Schema.optional(NonBlankString.check(Schema.isMaxLength(JOCA_FILES_PATH_MAX_LENGTH))),
  /** Must be `true` for `trash` operations. */
  confirm: Schema.optional(Schema.Boolean),
  /** Defaults to `"fail"`. `"rename"` never overwrites an existing target. */
  conflictPolicy: Schema.optional(JocaFilesConflictPolicy),
  /** The word `autoRename` puts in the new name, in the person's language: "notas (cópia).txt". */
  copyWord: Schema.optional(
    Schema.String.check(Schema.isPattern(/^\p{L}+$/u), Schema.isMaxLength(32)),
  ),
  requestId: TrimmedNonEmptyString.check(Schema.isMaxLength(128)),
});
export type JocaFilesChangeInput = typeof JocaFilesChangeInput.Type;

export const JocaFilesChangeResult = Schema.Struct({
  operation: JocaFilesChangeOperation,
  requestId: TrimmedNonEmptyString,
  sourcePath: Schema.String,
  destinationPath: Schema.NullOr(Schema.String),
  trashed: Schema.optional(Schema.Boolean),
  trashMethod: Schema.optional(
    Schema.Literals(["windows-recycle-bin", "macos-trash", "linux-gio", "xdg-trash"]),
  ),
  crossDeviceMove: Schema.optional(Schema.Boolean),
  observedAtMs: Schema.Number,
});
export type JocaFilesChangeResult = typeof JocaFilesChangeResult.Type;

export const JocaFilesThumbnailInput = Schema.Struct({
  rootRef: JocaFileRootRef,
  path: NonBlankString.check(Schema.isMaxLength(JOCA_FILES_PATH_MAX_LENGTH)),
  maxSize: Schema.optional(
    Schema.Int.check(
      Schema.isGreaterThanOrEqualTo(32),
      Schema.isLessThanOrEqualTo(JOCA_FILES_THUMBNAIL_MAX_SIZE),
    ),
  ),
});
export type JocaFilesThumbnailInput = typeof JocaFilesThumbnailInput.Type;

export const JocaFilesThumbnailResult = Schema.Struct({
  kind: Schema.Literals(["data-url", "client-image", "client-video", "client-pdf", "unsupported"]),
  dataUrl: Schema.optional(Schema.String),
  mimeType: Schema.optional(Schema.String),
  modifiedAtMs: Schema.NullOr(Schema.Number),
  sizeBytes: Schema.NullOr(NonNegativeInt),
  cacheHit: Schema.Boolean,
});
export type JocaFilesThumbnailResult = typeof JocaFilesThumbnailResult.Type;

export const JocaFilesErrorReason = Schema.Literals([
  "unauthorized-root",
  "path-escape",
  "invalid-name",
  "name-too-long",
  "not-found",
  "not-directory",
  "conflict",
  "into-itself",
  "confirmation-required",
  "read-only",
  "trash-failed",
  /** The disk's Recycle Bin does not take the item. Nothing was deleted. */
  "trash-unsupported",
  /** The item is locked, or this account may not remove it. */
  "trash-denied",
  /** The app's own data. */
  "app-data",
  /** Moved between disks: the copy is whole, but the original could not go. */
  "source-kept",
  /** The same, because this account may not remove the original. */
  "source-denied",
  /** The same, after part of the original was already gone: `kept` says where the whole copy is. */
  "source-incomplete",
  /** Something changed while it was copied. Nothing was removed: `kept` says where both are. */
  "source-changed",
  "timeout",
  "virtual-unavailable",
  "io",
]);
export type JocaFilesErrorReason = typeof JocaFilesErrorReason.Type;

export class JocaFilesError extends Schema.TaggedError<JocaFilesError>()("JocaFilesError", {
  reason: JocaFilesErrorReason,
  operation: Schema.String,
  path: Schema.optional(Schema.String),
  detail: Schema.String,
  kept: Schema.optional(Schema.Struct({ original: Schema.String, copy: Schema.String })),
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message(): string {
    return this.detail;
  }
}
