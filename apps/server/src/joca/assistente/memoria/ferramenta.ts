// JOCA: MEM — as ferramentas MCP `joca_memory` e `joca_memory_read`, em todos os chats.
import {
  JocaMemoryScopedApplyInput,
  NonNegativeInt,
  OrchestratorMcpFailure,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as McpInvocationContext from "../../../mcp/McpInvocationContext.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import { soEmChatsComMemoria } from "../rotinas/ferramenta.ts";

// JOCA: FERRAMENTAS-PARA-TODOS — every chat the owner drives, not only JOCA's.
export { eChatComMemoria as ehChatDoJoca } from "../rotinas/ferramenta.ts";

/** Which project and which assistant come from the calling chat, never from the model. */
const Ambito = Schema.Literals(["global", "project", "assistant"]);

const JocaMemoryTool = Tool.make("joca_memory", {
  description:
    "The lasting memory of this Joca Studio, already in your context in `<joca_memoria>` when it is not empty. One atomic batch per call: add; patch swaps `oldText` inside one entry for `content`; remove deletes the entry containing `oldText`. Save declarative facts that hold in future conversations, never instructions or secrets. When full, remove or shorten entries in the same batch.",
  parameters: Schema.Struct({
    scope: Ambito.annotate({
      description:
        "global: the person, their preferences, people. project: this project's decisions, conventions, lessons. assistant: your own notes, only if you are an assistant.",
    }),
    operations: JocaMemoryScopedApplyInput.fields.operations,
  }),
  success: Schema.Struct({
    scope: Ambito,
    /** Changes from a bot or a routine, which wait for the person's yes. */
    waitingForApproval: Schema.optional(NonNegativeInt),
    used: NonNegativeInt,
    limit: NonNegativeInt,
    entryCount: NonNegativeInt,
  }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
  ],
})
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, soEmChatsComMemoria);

const JocaMemoryReadTool = Tool.make("joca_memory_read", {
  description:
    "Read the lasting memory again: global, this project's and, in an assistant, its own notes. Your context has it from the start of the conversation; use this after it changed.",
  success: Schema.Struct({
    global: Schema.Array(Schema.String),
    project: Schema.optional(Schema.Array(Schema.String)),
    assistant: Schema.optional(Schema.Array(Schema.String)),
  }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [McpInvocationContext.McpInvocationContext],
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, soEmChatsComMemoria);

export const JocaMemoryToolkit = Toolkit.make(JocaMemoryTool, JocaMemoryReadTool);
