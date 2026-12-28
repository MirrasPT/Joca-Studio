// JOCA: JOCA-CHEFE — a ferramenta MCP `joca_overview`, só para o chat principal do JOCA: o estado
// do Joca Studio em todas as máquinas ligadas. Só lê e só corre quando o JOCA a chama.
import {
  // JOCA: JOCA-V2
  EnvironmentId,
  // JOCA: CONEXOES
  JocaConnectionId,
  OrchestratorMcpFailure,
  ProjectId,
  ThreadId,
  TrimmedNonEmptyString,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as McpInvocationContext from "../../../mcp/McpInvocationContext.ts";
import { ThreadManagementService } from "../../../orchestration-v2/ThreadManagementService.ts";
// JOCA: TAREFAS
import { ligacaoVisivel } from "../../tarefas/ligacao.ts";
import { descricaoDaFerramenta } from "../../tarefas/descricoes.ts";
import { soEmChatsDoDono, soNoChatPrincipalDoJoca } from "../rotinas/ferramenta.ts";

const JocaOverviewTool = Tool.make("joca_overview", {
  description:
    "Joca Studio now, on every linked machine: projects (active, archived) and threads working, waiting for the owner, stopped; per project its folder and latest chats with their state, pending question or approval and last reply. With the ids for t3_thread_launch, t3_thread_send, t3_thread_read. Call it first when the owner asks how projects are going.",
  // No `parameters`: an empty Schema.Struct({}) advertises `anyOf: [object, array]`, which MCP
  // clients reject (see worktree/tools.ts); Tool.EmptyParams advertises `type: "object"`.
  success: Schema.Struct({ text: Schema.String }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  // JOCA: JOCA-V2 — reads this machine's thread shells.
  dependencies: [McpInvocationContext.McpInvocationContext, ThreadManagementService],
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  // JOCA: FERRAMENTAS-PARA-TODOS
  .annotate(McpSchema.EnabledWhen, soEmChatsDoDono);

// JOCA: CONEXOES — any Google account of Settings → Connections; `connections` lists them.
const ContaGmail = JocaConnectionId;
const JocaConsultTool = Tool.make("joca_consult", {
  description:
    "Consult directly: gmail_search searches a mailbox; gmail_get reads a message by id; gmail_send sends a new email (to, subject, body) or, with replyTo set to a message id, replies in its thread; draft: true only saves it; gmail_change marks ids read or unread, archives, moves to the bin (trash, Gmail keeps it 30 days) or takes back from it (untrash); account is an id from connections. connections lists what is linked on this machine: Google accounts, API keys (names only), MCP servers and signed-in CLIs; never secrets.",
  parameters: Schema.Union([
    // JOCA: CONEXOES
    Schema.Struct({ action: Schema.Literal("connections") }),
    Schema.Struct({
      action: Schema.Literal("gmail_search"),
      account: ContaGmail,
      query: TrimmedNonEmptyString.check(Schema.isMaxLength(500)),
      pageToken: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(1024))),
    }),
    Schema.Struct({
      action: Schema.Literal("gmail_get"),
      account: ContaGmail,
      id: TrimmedNonEmptyString.check(Schema.isMaxLength(150)),
    }),
    Schema.Struct({
      action: Schema.Literal("gmail_send"),
      account: ContaGmail,
      to: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(2000))),
      subject: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(500))),
      replyTo: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(150))),
      body: TrimmedNonEmptyString.check(Schema.isMaxLength(50_000)),
      cc: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(2000))),
      bcc: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(2000))),
      html: Schema.optional(Schema.Boolean),
      draft: Schema.optional(Schema.Boolean),
    }),
    Schema.Struct({
      action: Schema.Literal("gmail_change"),
      account: ContaGmail,
      ids: Schema.Array(TrimmedNonEmptyString.check(Schema.isMaxLength(150))).check(
        Schema.isMinLength(1),
        Schema.isMaxLength(50),
      ),
      change: Schema.Literals(["mark_read", "mark_unread", "archive", "trash", "untrash"]),
    }),
  ]),
  success: Schema.Struct({ text: Schema.String }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [McpInvocationContext.McpInvocationContext, ThreadManagementService],
}).annotate(McpSchema.EnabledWhen, soNoChatPrincipalDoJoca);

// JOCA: TAREFAS — the connected task service. The first two only exist once one is connected, and
// all three are described with its name (see `comNomeDoServico` in McpHttpServer).
const soComServicoDeTarefas = (): boolean =>
  soNoChatPrincipalDoJoca() && ligacaoVisivel() !== undefined;
const RESPOSTA_DAS_TAREFAS = {
  success: Schema.Struct({ text: Schema.String }),
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [McpInvocationContext.McpInvocationContext, ThreadManagementService],
};
const TasksListTool = Tool.make("tasks_list", {
  description: descricaoDaFerramenta("tasks_list", undefined)!,
  ...RESPOSTA_DAS_TAREFAS,
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, soComServicoDeTarefas);
const TasksRequestTool = Tool.make("tasks_request", {
  description: descricaoDaFerramenta("tasks_request", undefined)!,
  parameters: Schema.Struct({
    method: Schema.Literals(["GET", "POST", "PATCH", "PUT", "DELETE"]),
    path: TrimmedNonEmptyString.check(Schema.isMaxLength(500)),
    body: Schema.optional(Schema.Unknown),
  }),
  ...RESPOSTA_DAS_TAREFAS,
}).annotate(McpSchema.EnabledWhen, soComServicoDeTarefas);
const SaveTasksCredentialTool = Tool.make("save_tasks_credential", {
  description: descricaoDaFerramenta("save_tasks_credential", undefined)!,
  parameters: Schema.Struct({
    name: Schema.optional(TrimmedNonEmptyString),
    address: Schema.optional(TrimmedNonEmptyString),
  }),
  ...RESPOSTA_DAS_TAREFAS,
})
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, soNoChatPrincipalDoJoca);

// JOCA: JOCA-V2 — create a project for the owner, only after the owner said yes.
const JocaProjectCreateTool = Tool.make("joca_project_create", {
  description:
    "Create a new project on this machine: a folder named after `name` inside `parentDir` (default: the owner's folder for new projects, else where most projects live), registered in Joca Studio. Only when the owner asked for it or said yes. Refuses system folders; an existing folder with files needs the owner's yes and `allowExisting: true`. Returns projectId and workspaceRoot for t3_thread_launch. For a linked machine use t3_project_create with its environmentId.",
  parameters: Schema.Struct({
    name: TrimmedNonEmptyString.check(Schema.isMaxLength(120)),
    parentDir: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(1000))),
    allowExisting: Schema.optional(Schema.Boolean),
  }),
  success: Schema.Struct({
    projectId: ProjectId,
    workspaceRoot: Schema.String,
    title: Schema.String,
    created: Schema.Boolean,
  }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [McpInvocationContext.McpInvocationContext, ThreadManagementService],
})
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, soNoChatPrincipalDoJoca);

// JOCA: JOCA-V2 — the workers JOCA launched: see them, put one away, or pass the owner's answer on.
const JocaWorkerManageTool = Tool.make("joca_worker_manage", {
  description:
    "The workers you launched. list: each with its state and ids. dismiss: take one that is done or no longer matters off the list. answer: send the owner's answer or decision to a worker that asked (its words, not yours), on this machine; for a linked machine use t3_thread_send.",
  parameters: Schema.Union([
    Schema.Struct({ action: Schema.Literal("list") }),
    Schema.Struct({
      action: Schema.Literal("dismiss"),
      threadId: ThreadId,
      environmentId: Schema.optional(EnvironmentId),
    }),
    Schema.Struct({
      action: Schema.Literal("answer"),
      threadId: ThreadId,
      message: TrimmedNonEmptyString.check(Schema.isMaxLength(20_000)),
    }),
  ]),
  success: Schema.Struct({ text: Schema.String }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [McpInvocationContext.McpInvocationContext, ThreadManagementService],
})
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, soNoChatPrincipalDoJoca);

export const JocaOverviewToolkit = Toolkit.make(
  JocaOverviewTool,
  JocaConsultTool,
  JocaProjectCreateTool,
  JocaWorkerManageTool,
  // JOCA: TAREFAS
  TasksListTool,
  TasksRequestTool,
  SaveTasksCredentialTool,
);
