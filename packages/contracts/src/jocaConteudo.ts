import * as Schema from "effect/Schema";

import { AssetCreateUrlResult, type AssetResource } from "./assets.ts";
import { EnvironmentId, NonNegativeInt, ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { PreviewTabId } from "./preview.ts";

export const JOCA_PREVIEW_OPEN_EVENT = "joca.preview.open" as const;
export const JOCA_PREVIEW_RESOLVE_METHOD = "joca.previewResolve" as const;
export const JOCA_PREVIEW_OPEN_TOOL = "joca_preview_open" as const;

export const JocaPreviewKind = Schema.Literals([
  "file",
  "html",
  "image",
  "video",
  "audio",
  "pdf",
  "office",
  "archive",
]);
export type JocaPreviewKind = typeof JocaPreviewKind.Type;

const RESOURCE_PATH_MAX_LENGTH = 4096;

/**
 * Authorized resource reference for chat previews and `joca_preview_open`.
 * Always thread- or attachment-scoped; never an unvalidated arbitrary host path.
 */
export const JocaPreviewResourceRef = Schema.Union([
  Schema.TaggedStruct("attachment", {
    attachmentId: TrimmedNonEmptyString.check(Schema.isMaxLength(256)),
    fileName: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(255))),
    mimeType: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(100))),
  }),
  Schema.TaggedStruct("workspace-file", {
    path: TrimmedNonEmptyString.check(Schema.isMaxLength(RESOURCE_PATH_MAX_LENGTH)),
  }),
  Schema.TaggedStruct("media-file", {
    path: TrimmedNonEmptyString.check(Schema.isMaxLength(RESOURCE_PATH_MAX_LENGTH)),
  }),
]);
export type JocaPreviewResourceRef = typeof JocaPreviewResourceRef.Type;

export function jocaPreviewResourceToAssetResource(
  resourceRef: JocaPreviewResourceRef,
  threadId: ThreadId,
  fullPage: boolean,
): AssetResource {
  const isolation = fullPage ? {} : { renderIntent: "isolated" as const };
  switch (resourceRef._tag) {
    case "attachment":
      return {
        _tag: "attachment",
        attachmentId: resourceRef.attachmentId,
        ...(resourceRef.fileName !== undefined ? { fileName: resourceRef.fileName } : {}),
        ...(resourceRef.mimeType !== undefined ? { mimeType: resourceRef.mimeType } : {}),
        disposition: "inline",
        renderIntent: "isolated",
      };
    case "workspace-file":
      return {
        _tag: "workspace-file",
        threadId,
        path: resourceRef.path,
        ...isolation,
      };
    case "media-file":
      return {
        _tag: "media-file",
        threadId,
        path: resourceRef.path,
        ...isolation,
      };
  }
}

export const JocaPreviewOpenEvent = Schema.Struct({
  requestId: TrimmedNonEmptyString.check(Schema.isMaxLength(128)),
  environmentId: EnvironmentId,
  threadId: ThreadId,
  resourceRef: JocaPreviewResourceRef,
  kind: JocaPreviewKind,
  atMs: Schema.optionalKey(NonNegativeInt),
});
export type JocaPreviewOpenEvent = typeof JocaPreviewOpenEvent.Type;

export const JocaPreviewOpenResult = Schema.Struct({
  requestId: TrimmedNonEmptyString.check(Schema.isMaxLength(128)),
  tabId: Schema.optionalKey(PreviewTabId),
  error: Schema.optionalKey(TrimmedNonEmptyString),
});
export type JocaPreviewOpenResult = typeof JocaPreviewOpenResult.Type;

export const JocaPreviewResolveInput = Schema.Struct({
  resourceRef: JocaPreviewResourceRef,
  threadId: ThreadId,
  /**
   * A project page with the network and the files of its folder. Only for a page the person
   * clicked to open: without it, a page comes in its box, with only the pictures, styles and
   * fonts it names from its own folder. An attached page comes with none.
   */
  fullPage: Schema.optionalKey(Schema.Boolean),
});
export type JocaPreviewResolveInput = typeof JocaPreviewResolveInput.Type;

export const JocaPreviewResolveResult = Schema.Struct({
  relativeUrl: AssetCreateUrlResult.fields.relativeUrl,
  expiresAt: Schema.Number,
  kind: JocaPreviewKind,
  fileName: TrimmedNonEmptyString.check(Schema.isMaxLength(255)),
  mimeType: TrimmedNonEmptyString.check(Schema.isMaxLength(128)),
  sizeBytes: NonNegativeInt,
  /** Changes when the file does, unlike `relativeUrl`, which is signed again on every call. */
  revision: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(256))),
  /** The page names scripts or pages beside it, which its box never loads: it is not shown there. */
  needsFullPage: Schema.optionalKey(Schema.Literal(true)),
  /** The page shows, without something it names: on the internet, not there, or not allowed. */
  missingParts: Schema.optionalKey(Schema.Literal(true)),
});
export type JocaPreviewResolveResult = typeof JocaPreviewResolveResult.Type;

export class JocaPreviewResolveError extends Schema.TaggedError<JocaPreviewResolveError>()(
  "JocaPreviewResolveError",
  {
    /** `unavailable` means the environment could not tell: the file may well be there. */
    reason: Schema.Literals(["not-found", "forbidden", "unsupported", "too-large", "unavailable"]),
    detail: Schema.String,
  },
) {
  override get message(): string {
    return this.detail;
  }
}

/** The tool takes only files of the calling thread: its attachments and its project folder. */
export const JocaPreviewOpenToolInput = Schema.Struct({
  resourceRef: Schema.Union([
    JocaPreviewResourceRef.members[0],
    JocaPreviewResourceRef.members[1],
  ]).annotate({
    description:
      "`attachment` with an attachment id of this thread, or `workspace-file` with a path relative to the project folder.",
  }),
  atMs: Schema.optionalKey(
    NonNegativeInt.annotate({ description: "Where a video or sound starts, in milliseconds." }),
  ),
  open: Schema.optionalKey(
    Schema.Boolean.annotate({
      description: "Show the tab to the user. Default true. False for background only.",
    }),
  ),
});
export type JocaPreviewOpenToolInput = typeof JocaPreviewOpenToolInput.Type;

export const JocaPreviewOpenToolResult = Schema.Struct({
  tabId: PreviewTabId,
  kind: JocaPreviewKind,
  fileName: Schema.String,
  needsFullPage: Schema.optionalKey(Schema.Literal(true)),
  missingParts: Schema.optionalKey(Schema.Literal(true)),
});
export type JocaPreviewOpenToolResult = typeof JocaPreviewOpenToolResult.Type;

/** A sentence said in a video, and when. A producer may keep more fields on its own moments. */
export const JocaVideoMoment = Schema.Struct({
  atMs: NonNegativeInt,
  text: TrimmedNonEmptyString.check(Schema.isMaxLength(2000)),
});
export type JocaVideoMoment = typeof JocaVideoMoment.Type;
