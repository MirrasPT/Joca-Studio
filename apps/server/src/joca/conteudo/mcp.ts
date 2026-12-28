import {
  JOCA_PREVIEW_OPEN_TOOL,
  JocaPreviewOpenToolInput,
  JocaPreviewOpenToolResult,
  OrchestratorMcpFailure,
  PreviewAutomationError,
  type PreviewAutomationStatus,
} from "@t3tools/contracts";
import { jocaBrowserPreviewUrl } from "@t3tools/shared/jocaConteudo";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as ServerConfig from "../../config.ts";
import * as McpInvocationContext from "../../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../../mcp/McpToolAccess.ts";
import * as PreviewAutomationBroker from "../../mcp/PreviewAutomationBroker.ts";
import * as ThreadManagementService from "../../orchestration-v2/ThreadManagementService.ts";
import { resolvePreviewResource } from "./previewResource.ts";

const PreviewOpenTool = Tool.make(JOCA_PREVIEW_OPEN_TOOL, {
  description:
    "Open a file of this thread in a browser tab the user sees: PDF, Word, Excel, PowerPoint, ZIP, HTML, image, video or sound. Use it when the user asks to open or see a file; `preview_open` is for web pages and dev servers. HTML runs offline with local CSS, fonts, images; if `needsFullPage`, tell the user to use 'Open the page' under your reply.",
  parameters: JocaPreviewOpenToolInput,
  success: JocaPreviewOpenToolResult,
  failure: Schema.Union([PreviewAutomationError, OrchestratorMcpFailure]),
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    PreviewAutomationBroker.PreviewAutomationBroker,
  ],
})
  .annotate(Tool.Title, "Open file in browser")
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

export const toolkit = Toolkit.make(PreviewOpenTool);

type ResolveServices = Effect.Services<ReturnType<typeof resolvePreviewResource>>;

const refused = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });

export const handlersLayer = McpToolAccess.toLayer(
  toolkit,
  Effect.gen(function* () {
    const services = yield* Effect.context<ResolveServices>();
    const config = yield* ServerConfig.ServerConfig;
    return {
      [JOCA_PREVIEW_OPEN_TOOL]: McpToolAccess.actsAsCaller((input: JocaPreviewOpenToolInput) =>
        Effect.gen(function* () {
          const scope = yield* McpInvocationContext.requireThreadMcpCapability("preview");
          const broker = yield* PreviewAutomationBroker.PreviewAutomationBroker;
          const file = yield* resolvePreviewResource(
            { resourceRef: input.resourceRef, threadId: scope.thread.threadId },
            { onlyThread: true },
          ).pipe(
            Effect.provideContext(services),
            Effect.mapError((error) => refused(error.detail)),
          );
          const url = jocaBrowserPreviewUrl({
            assetUrl: `http://localhost:${config.port}${file.relativeUrl}`,
            kind: file.kind,
            name: file.fileName,
            mimeType: file.mimeType,
            atMs: input.atMs,
          });
          if (url === null) return yield* refused("The file address could not be created.");
          const opened = yield* broker.invoke<PreviewAutomationStatus>({
            scope,
            operation: "open",
            input: {
              reuseExistingTab: false,
              ...(input.open === undefined ? {} : { open: input.open, show: input.open }),
            },
          });
          if (opened.tabId === null) return yield* refused("The browser did not open a tab.");
          const { pathname, search, hash } = new URL(url);
          // Each client reaches this server its own way, so the address is left for it to complete.
          const { tabId } = opened;
          yield* broker
            .invoke<PreviewAutomationStatus>({
              scope,
              operation: "navigate",
              input: {
                target: {
                  kind: "environment-port",
                  port: config.port,
                  path: `${pathname}${search}${hash}`,
                },
              },
              tabId,
            })
            .pipe(
              // The tab is still blank, and the reason to report is the failed navigation.
              Effect.onError(() =>
                broker.invoke({ scope, operation: "close", input: {}, tabId }).pipe(Effect.ignore),
              ),
            );
          return {
            tabId,
            kind: file.kind,
            fileName: file.fileName,
            ...(file.needsFullPage ? { needsFullPage: true as const } : {}),
            ...(file.missingParts ? { missingParts: true as const } : {}),
          };
        }),
      ),
    };
  }),
);
