import { OrchestratorMcpFailure } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import * as HtmlRender from "../../../htmlRender/HtmlRender.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { loadCaller } from "../../threadAccess.ts";
import { HtmlPreviewToolkit, HtmlRenderToolkit, type HtmlToolkit } from "./tools.ts";

const INVALID_PAGE_ERRORS = new Set([
  "HtmlRenderFileError",
  "HtmlRenderFileNotFoundError",
  "HtmlRenderFileTooLargeError",
  "HtmlRenderImagesNotFoundError",
  "HtmlRenderImageTooLargeError",
  "HtmlRenderPageTooLargeError",
  "HtmlRenderViewportHeightError",
]);

const toFailure = (error: { readonly _tag: string; readonly message: string }) =>
  new OrchestratorMcpFailure({
    code:
      error._tag === "HtmlRenderLocalImagesDeniedError"
        ? "capability_denied"
        : INVALID_PAGE_ERRORS.has(error._tag)
          ? "invalid_request"
          : "orchestration_error",
    message: error.message,
  });

// The server reads the file, and each local image the page names, for the caller, so only a thread
// that reads files without asking may pass a path or name a local image; a supervised thread
// passes the HTML and image data its provider already let it read.
const pageSource = Effect.fn("HtmlToolkit.pageSource")(function* (input: {
  readonly html?: string | undefined;
  readonly path?: string | undefined;
}) {
  const { limits } = yield* loadCaller();
  const localImages = limits.runtimeMode === "full-access";
  if (input.html !== undefined && input.path === undefined) {
    return { html: input.html, localImages };
  }
  if (input.path === undefined || input.html !== undefined) {
    return yield* new OrchestratorMcpFailure({
      code: "invalid_request",
      message: "Pass exactly one of html or path.",
    });
  }
  if (!localImages) {
    return yield* new OrchestratorMcpFailure({
      code: "capability_denied",
      message: "Pass html instead of path: only full-access threads may pass a path.",
    });
  }
  return { path: input.path, localImages };
});

const MAX_NAMED_FILES = 20;

/** What the agent hears about the files its page names that did not come. */
const missingNotice = (
  missing: ReadonlyArray<string>,
  source: { readonly path?: string; readonly localImages: boolean },
) => {
  if (missing.length === 0) return undefined;
  const names = missing.slice(0, MAX_NAMED_FILES).map((name) => JSON.stringify(name.slice(0, 200)));
  const more = missing.length > names.length ? ` and ${missing.length - names.length} more` : "";
  const why =
    source.path !== undefined
      ? "Only images, CSS and fonts in the page's own folder or below come in, never through a link: put them there, or embed them as data: URIs."
      : source.localImages
        ? "HTML passed inline has no folder: write the page to a file beside them and pass path instead."
        : "HTML passed inline has no folder: embed them as data: URIs.";
  return `Missing from the page: ${names.join(", ")}${more}. ${why}`;
};

const handlers = {
  // Local-file access limits this host browser to T3-launched agents.
  html_preview: McpToolAccess.readsAsCaller((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const htmlRender = yield* HtmlRender.HtmlRender;
      const source = yield* pageSource(input);
      const { png, missingFiles, ...preview } = yield* htmlRender
        .preview({
          ...source,
          threadId: scope.thread?.threadId,
          width: input.width,
          appearance: input.appearance,
        })
        .pipe(Effect.mapError(toFailure));
      const notice = missingNotice(missingFiles, source);
      return {
        ...preview,
        ...(notice === undefined ? {} : { notice }),
        screenshot: {
          mimeType: "image/png" as const,
          data: png,
          width: preview.width,
          height: preview.capturedHeight,
        },
      };
    }),
  ),
  html_render: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const { thread } = yield* McpInvocationContext.requireThreadScope(scope, "html_render");
      const htmlRender = yield* HtmlRender.HtmlRender;
      const source = yield* pageSource(input);
      const { reference, missingFiles } = yield* htmlRender
        .publish({ ...source, threadId: thread.threadId, title: input.title, height: input.height })
        .pipe(Effect.mapError(toFailure));
      const notice = missingNotice(missingFiles, source);
      return {
        htmlRender: reference,
        message: `Shown to the reader above your reply. Don't mention or describe the page; reply with only what it doesn't already say.${notice === undefined ? "" : ` ${notice}`}`,
      };
    }),
  ),
} satisfies McpToolAccess.Handlers<typeof HtmlToolkit.tools>;

export const layerPreview = McpToolAccess.toLayer(HtmlPreviewToolkit, {
  html_preview: handlers.html_preview,
});

export const layerRender = McpToolAccess.toLayer(HtmlRenderToolkit, {
  html_render: handlers.html_render,
});
