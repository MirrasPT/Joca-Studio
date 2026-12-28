// Joca Studio — the `joca_screen_*` tools: an assistant's own screen in the assistants' computer.
// No tool takes an assistant: whose screen it is comes from who calls.
import {
  JocaScreenActInput,
  JocaScreenResult,
  JocaScreenScreenshotResult,
  OrchestratorMcpFailure,
} from "@t3tools/contracts";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as McpInvocationContext from "../../mcp/McpInvocationContext.ts";
import * as ThreadManagementService from "../../orchestration-v2/ThreadManagementService.ts";
import { JOCA_SCREEN_PEER_TOOL, JocaScreenPeerInput, JocaScreenPeerSuccess } from "./screens.ts";

const dependencies = [
  McpInvocationContext.McpInvocationContext,
  ThreadManagementService.ThreadManagementService,
];

const ObserveTool = Tool.make("joca_screen_observe", {
  description:
    "Read the page on your own screen as text; controls are tagged [N]. Your screen is a browser in the assistants' virtual computer, not the user's computer. Opens it if needed.",
  success: JocaScreenResult,
  failure: OrchestratorMcpFailure,
  dependencies,
})
  .annotate(Tool.Title, "Read your screen")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenWithoutAssistant);

const ActTool = Tool.make("joca_screen_act", {
  description:
    "Act on your own virtual screen. open {url}; back; click {ref | x,y, count}; type {text, ref?}; key {key: Enter, Tab, Escape, Up, Down, space, ctrl+a...}; scroll {down: notches, negative up}. Every press happens at once, so buy, pay, delete, send or publish only what the user asked for. To sign in, use joca_vault_fill kind login; if it refuses, ask the user to take control of your screen.",
  parameters: JocaScreenActInput,
  success: JocaScreenResult,
  failure: OrchestratorMcpFailure,
  dependencies,
})
  .annotate(Tool.Title, "Use your screen")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, true)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenWithoutAssistant);

export const VirtualScreenshotTool = Tool.make("joca_screen_screenshot", {
  description:
    "JPEG of the page on your own virtual screen; click in it with x,y in its pixels. Use when joca_screen_observe is not enough.",
  success: JocaScreenScreenshotResult,
  failure: OrchestratorMcpFailure,
  dependencies,
})
  .annotate(Tool.Title, "Screenshot your screen")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenWithoutAssistant);

// Only another machine calls this one, for an assistant whose screen is shown here.
const PeerTool = Tool.make(JOCA_SCREEN_PEER_TOOL, {
  description: "Between linked Joca Studio machines: drives the screen of a calling assistant.",
  parameters: JocaScreenPeerInput,
  success: JocaScreenPeerSuccess,
  failure: OrchestratorMcpFailure,
  dependencies,
})
  .annotate(Tool.Title, "Assistant screen (linked machine)")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, true)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.linkedCallersOnly);

export const VirtualScreenToolkit = Toolkit.make(ObserveTool, ActTool);
export const VirtualScreenshotToolkit = Toolkit.make(VirtualScreenshotTool);
export const VirtualScreenPeerToolkit = Toolkit.make(PeerTool);
