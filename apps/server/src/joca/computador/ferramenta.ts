// JOCA: COMPUTADOR — as ferramentas `computer_*`: ler janelas em texto primeiro, agir por elemento,
// várias ações numa chamada, e a imagem só quando o texto não chega.
import {
  ComputerActInput,
  ComputerActResult,
  ComputerAnnotateInput,
  ComputerBatchInput,
  ComputerObserveInput,
  ComputerObserveResult,
  ComputerScreenshotInput,
  ComputerScreenshotResult,
  ComputerWindowInput,
  OrchestratorMcpFailure,
} from "@t3tools/contracts";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as McpInvocationContext from "../../mcp/McpInvocationContext.ts";
import * as ThreadManagementService from "../../orchestration-v2/ThreadManagementService.ts";
import { ServerSettingsService } from "../../serverSettings.ts";
import * as CuaDriver from "./CuaDriver.ts";

const dependencies = [
  McpInvocationContext.McpInvocationContext,
  ThreadManagementService.ThreadManagementService,
  CuaDriver.CuaDriver,
  ServerSettingsService,
];

const ComputerObserveTool = Tool.make("computer_observe", {
  description:
    "See an app on the user's computer as text. Without pid: lists the open windows (pid, windowId, app, title). With pid: the window's clickable elements, each tagged [N]; act on one with element_token `<snapshotId>:N`. Later reads of the same window return only what changed. Pass `query` when you know what you look for: it is the cheapest read. Prefer this over computer_screenshot.",
  parameters: ComputerObserveInput,
  success: ComputerObserveResult,
  failure: OrchestratorMcpFailure,
  dependencies,
})
  .annotate(Tool.Title, "Read the screen")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const ComputerActTool = Tool.make("computer_act", {
  description:
    "Use the mouse and keyboard on the user's computer, behind their windows. Every action but launch_app names its window with element_token or pid; add window_id (windowId in computer_observe) when that pid has several windows. Actions: launch_app {name: as the Start menu shows it in the user's language, or the .exe name}, bring_to_front {pid} (together mode only), click/double_click/right_click {element_token | pid,x,y}, type_text {element_token | pid, text}, press_key {pid, key}, hotkey {pid, keys}, scroll {pid, direction, amount}, drag, set_value {element_token, value}, invoke_menu. On background_unavailable, repeat the step with delivery_mode \"foreground\", which borrows the user's mouse for up to 30 seconds. Below Full access, the first use of each program and each loan of the mouse ask the user. After Stop, do not try again. Several steps: computer_batch.",
  parameters: ComputerActInput,
  success: ComputerActResult,
  failure: OrchestratorMcpFailure,
  dependencies,
})
  .annotate(Tool.Title, "Use the computer")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, true)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const ComputerBatchTool = Tool.make("computer_batch", {
  description:
    "Run up to 30 computer_act steps in one call, in order, stopping at the first failure. Fewer round trips: the fastest way to fill a form or click through a known sequence.",
  parameters: ComputerBatchInput,
  success: ComputerActResult,
  failure: OrchestratorMcpFailure,
  dependencies,
})
  .annotate(Tool.Title, "Use the computer (several steps)")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, true)
  .annotate(Tool.Idempotent, false)
  .annotate(Tool.OpenWorld, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const ComputerAnnotateTool = Tool.make("computer_annotate", {
  description:
    "Draw over one window on the user's screen to show them something: arrows, boxes, circles and short notes. Each mark takes an element_token or points in computer_screenshot pixels (arrow from-to, box and circle two corners, note one plus label). Replaces your earlier marks; [] clears. They stay after your turn until the user clears them, writes to you, moves that window, or a minute passes. In separate mode, only when they asked (userAsked).",
  parameters: ComputerAnnotateInput,
  success: ComputerActResult,
  failure: OrchestratorMcpFailure,
  dependencies,
})
  .annotate(Tool.Title, "Draw on the screen")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const ComputerWindowTool = Tool.make("computer_window", {
  description:
    "Arrange windows on the user's screen, together mode only. Each window (pid from computer_observe) takes a slot, or x, y, width, height in screen pixels, and front:true to bring it forward. Never closes or minimises. The answer says where each one landed and which monitors exist. The user can put them back once your turn ends.",
  parameters: ComputerWindowInput,
  success: ComputerActResult,
  failure: OrchestratorMcpFailure,
  dependencies,
})
  .annotate(Tool.Title, "Arrange windows")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

export const ComputerScreenshotTool = Tool.make("computer_screenshot", {
  description:
    "PNG of one window (pid) or the whole screen. Costs about 1 000-1 800 tokens: use it only when computer_observe shows nothing useful (canvas, games, images). Click on it with pid + x,y in its pixels.",
  parameters: ComputerScreenshotInput,
  success: ComputerScreenshotResult,
  failure: OrchestratorMcpFailure,
  dependencies,
})
  .annotate(Tool.Title, "Screenshot the computer")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

export const ComputerStandardToolkit = Toolkit.make(
  ComputerObserveTool,
  ComputerActTool,
  ComputerBatchTool,
  ComputerAnnotateTool,
  ComputerWindowTool,
);

export const ComputerScreenshotToolkit = Toolkit.make(ComputerScreenshotTool);
