import {
  JocaPreviewResolveError,
  jocaPreviewResourceToAssetResource,
  type AssetAccessError,
  type JocaPreviewResolveInput,
  type JocaPreviewResolveResult,
} from "@t3tools/contracts";
import { hostPreviewMimeTypeFromExtension } from "@t3tools/shared/filePreview";
import { jocaPreviewKind } from "@t3tools/shared/jocaConteudo";
import { JOCA_ISOLATED_HTML_MAX_BYTES } from "@t3tools/shared/jocaHtmlIsolado";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import type * as PlatformError from "effect/PlatformError";
import * as Schema from "effect/Schema";

import {
  ASSET_ROUTE_PREFIX,
  issueAssetUrl,
  type ResolvedAsset,
  resolveAsset,
} from "../../assets/AssetAccess.ts";
import { readFileRevision } from "../../assets/MediaFile.ts";
import {
  parseThreadSegmentFromAttachmentId,
  toSafeThreadAttachmentSegment,
} from "../../attachmentStore.ts";
import * as ThreadManagementService from "../../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../../project/ProjectService.ts";
import * as WorkspacePaths from "../../workspace/WorkspacePaths.ts";
import { readPageFiles } from "./pageFiles.ts";

const failure = (reason: JocaPreviewResolveError["reason"], detail: string) =>
  new JocaPreviewResolveError({ reason, detail });

const NOT_FOUND = failure(
  "not-found",
  "The file was not found. It may have been moved or deleted.",
);
// A passing fault must not read as a missing file: a card would go looking for another one.
const UNAVAILABLE = failure("unavailable", "The file could not be opened.");

const isGoneRoot = Schema.is(
  Schema.Union([
    WorkspacePaths.WorkspaceRootNotExistsError,
    WorkspacePaths.WorkspaceRootNotDirectoryError,
  ]),
);

const fromAssetError = (error: AssetAccessError) => {
  switch (error._tag) {
    case "AssetPreviewTypeValidationError":
      return failure("unsupported", "This type of file has no preview.");
    case "AssetWorkspaceAssetNotFoundError":
    case "AssetAttachmentNotFoundError":
    case "AssetWorkspacePathValidationError":
    case "AssetWorkspaceContextNotFoundError":
      return NOT_FOUND;
    case "AssetWorkspaceRootNormalizationError":
      return isGoneRoot(error.cause) ? NOT_FOUND : UNAVAILABLE;
    default:
      return UNAVAILABLE;
  }
};

const fromFileError = (error: PlatformError.PlatformError) =>
  error.reason._tag === "NotFound" ? NOT_FOUND : UNAVAILABLE;

const threadFolder = Effect.fn("JocaConteudo.threadFolder")(function* (
  threadId: JocaPreviewResolveInput["threadId"],
) {
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const projects = yield* ProjectService.ProjectService;
  const { thread } = yield* threads
    .getThreadRecords(threadId, [])
    .pipe(Effect.mapError(() => UNAVAILABLE));
  if (thread.worktreePath) return thread.worktreePath;
  const project = yield* projects
    .getById(thread.projectId)
    .pipe(Effect.mapError(() => UNAVAILABLE));
  return Option.isSome(project) ? project.value.workspaceRoot : null;
});

/** A copied chat keeps the attachments of the chat it came from, under that chat's name. */
const threadShowsAttachment = Effect.fn("JocaConteudo.threadShowsAttachment")(function* (
  threadId: JocaPreviewResolveInput["threadId"],
  attachmentId: string,
) {
  if (
    parseThreadSegmentFromAttachmentId(attachmentId) === toSafeThreadAttachmentSegment(threadId)
  ) {
    return true;
  }
  const threads = yield* ThreadManagementService.ThreadManagementService;
  return yield* threads.getThreadProjection(threadId).pipe(
    Effect.map(({ visibleTurnItems }) =>
      visibleTurnItems.some(
        ({ item }) =>
          item.type === "user_message" &&
          item.attachments.some((attachment) => attachment.id === attachmentId),
      ),
    ),
    Effect.orElseSucceed(() => false),
  );
});

/**
 * `onlyThread` is for agents: the file must be an attachment of the thread or stay inside its
 * folder once links are followed. A page it opens is always isolated: nobody clicked.
 */
export const resolvePreviewResource = Effect.fn("JocaConteudo.resolvePreviewResource")(function* (
  input: JocaPreviewResolveInput,
  options?: { readonly onlyThread?: boolean },
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { resourceRef, threadId } = input;
  const onlyThread = options?.onlyThread === true;
  const fullPage = !onlyThread && input.fullPage === true;

  if (
    onlyThread &&
    (resourceRef._tag === "media-file" ||
      (resourceRef._tag === "attachment" &&
        !(yield* threadShowsAttachment(threadId, resourceRef.attachmentId))))
  ) {
    return yield* failure("forbidden", "Only files of this conversation can be opened.");
  }

  const folder = resourceRef._tag === "attachment" ? null : yield* threadFolder(threadId);
  const requestedKind =
    resourceRef._tag === "attachment" ? null : jocaPreviewKind({ name: resourceRef.path });
  const resource =
    resourceRef._tag === "workspace-file" &&
    folder !== null &&
    (requestedKind === "video" || requestedKind === "audio")
      ? // Only the draft form of a project file grants video and sound.
        { _tag: "draft-workspace-file" as const, cwd: folder, path: resourceRef.path }
      : jocaPreviewResourceToAssetResource(resourceRef, threadId, fullPage);

  const issued = yield* issueAssetUrl({
    resource,
    ...(folder === null ? {} : { workspaceRoot: folder }),
  }).pipe(Effect.mapError(fromAssetError));

  // Reading the signed address back gives the file it really serves.
  const [token = "", servedName = ""] = issued.relativeUrl
    .slice(`${ASSET_ROUTE_PREFIX}/`.length)
    .split("/");
  const served: ResolvedAsset | null = yield* resolveAsset(token, servedName);
  if (served?.kind !== "file") return yield* UNAVAILABLE;
  if (served.download) return yield* failure("unsupported", "This type of file has no preview.");

  if (onlyThread && folder !== null) {
    const root = yield* fileSystem.realPath(folder).pipe(Effect.mapError(fromFileError));
    const relative = path.relative(root, served.path);
    if (relative.startsWith("..") || path.isAbsolute(relative)) {
      return yield* failure("forbidden", "Only files of this conversation can be opened.");
    }
  }

  const fileName =
    (resourceRef._tag === "attachment" ? resourceRef.fileName : undefined) ??
    path.basename(served.path);
  const mimeType =
    served.mimeType ??
    hostPreviewMimeTypeFromExtension(path.extname(served.path)) ??
    "application/octet-stream";
  const kind = jocaPreviewKind({ name: fileName, mimeType });
  const info = yield* fileSystem.stat(served.path).pipe(Effect.mapError(fromFileError));
  const sizeBytes = Number(info.size);
  const attached = resourceRef._tag === "attachment";
  const isolated = kind === "html" && (attached || !fullPage);
  if (isolated && sizeBytes > JOCA_ISOLATED_HTML_MAX_BYTES) {
    return yield* failure(
      "too-large",
      attached
        ? "This page is too large to preview. Download it instead."
        : "This page is too large to show here. Open it instead.",
    );
  }
  // An attached page has no folder of its own, nor a fuller version to offer.
  const page =
    isolated && !attached
      ? yield* readPageFiles(
          served.path,
          yield* fileSystem.readFileString(served.path).pipe(Effect.mapError(fromFileError)),
          false,
        )
      : null;
  // The same form `assets.createUrl` reports, so a card and a link's menu agree on a file's tab.
  let revision = issued.fileRevision ?? (yield* readFileRevision(served.path));
  if (revision !== null && page !== null && page.revisions.length > 0) {
    // A picture made again changes the page too.
    const digest = yield* Digest.Digest;
    const files = yield* digest
      .digestHex(Digest.sha256, new TextEncoder().encode(page.revisions.join("\n")))
      .pipe(Effect.mapError(() => UNAVAILABLE));
    revision = `${revision}+${files.slice(0, 32)}`;
  }
  return {
    relativeUrl: issued.relativeUrl,
    expiresAt: issued.expiresAt,
    kind,
    fileName,
    mimeType,
    sizeBytes,
    ...(revision === null ? {} : { revision }),
    ...(page?.needsFullPage ? { needsFullPage: true as const } : {}),
    ...(page?.missingParts ? { missingParts: true as const } : {}),
  } satisfies JocaPreviewResolveResult;
}, Effect.scoped);
