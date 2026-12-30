// oxlint-disable effecttsgo/node-builtin-import -- Compares real paths, as the file explorer does.
// Joca Studio — com uma reposição por aplicar, os pedidos dos clientes e as ferramentas dos agentes que escreviam
// no que vai ser trocado são recusados aqui. As mensagens e os chats, venham de onde vierem, recusa-os o orquestrador.
import * as NodePath from "node:path";

import {
  AuthOrchestrationOperateScope,
  WS_METHODS,
  ORCHESTRATION_V2_WS_METHODS,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { McpSchema } from "effect/ai";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { RPC_REQUIRED_SCOPES } from "../../auth/RpcAuthorization.ts";
import * as ServerConfig from "../../config.ts";
import * as ServerSettings from "../../serverSettings.ts";
import { linguaDaPessoa } from "../gasto/frases.ts";
import { isWithinCanonicalRoot, realpathWithFallback } from "../ficheiros/pathGuard.ts";
import { PASTAS_DOS_DADOS } from "./assistentes.ts";
import { faltaReiniciar, recusaAteReiniciar } from "./pendente.ts";

/** Need the right to operate, but only read, stop work, or write to what a restore leaves alone. */
const PASSAM: ReadonlySet<string> = new Set([
  // Decided for each command by the orchestrator, which lets a running turn end.
  ORCHESTRATION_V2_WS_METHODS.dispatchCommand,
  ORCHESTRATION_V2_WS_METHODS.stopWorkflow,
  ORCHESTRATION_V2_WS_METHODS.forceStopThread,
  WS_METHODS.jocaEnsureAssistant,
  WS_METHODS.jocaMainChatEnsure,
  WS_METHODS.workflowsAnswer,
  WS_METHODS.workflowsCancel,
  WS_METHODS.jocaActivityStop,
  WS_METHODS.jocaAssistantsSuspend,
  WS_METHODS.threadHandoffCancel,
  WS_METHODS.worktreeSetupCancel,
  WS_METHODS.secretsAnswerRequest,
  WS_METHODS.secretsStorePasted,
  WS_METHODS.agentFeedbackAnswerRequest,
  WS_METHODS.jocaPermissionDecide,
  WS_METHODS.jocaPermissionDecideByVoice,
  WS_METHODS.jocaRequestRead,
  WS_METHODS.jocaPaymentDecide,
  WS_METHODS.jocaApproverEnroll,
  WS_METHODS.jocaApproverDecide,
  WS_METHODS.jocaCredentialRemove,
  WS_METHODS.jocaPushRegister,
  WS_METHODS.jocaPushUnregister,
  WS_METHODS.jocaNoticesMarkSeen,
  WS_METHODS.jocaUsageRecord,
  WS_METHODS.jocaGenerateTheme,
  WS_METHODS.jocaRequestPrepare,
  WS_METHODS.jocaRequestCorrect,
  WS_METHODS.jocaRequestSendAsIs,
  WS_METHODS.jocaTranslatorRead,
  WS_METHODS.jocaTermsSeen,
  WS_METHODS.jocaCorrections,
  WS_METHODS.jocaAudioSubscribe,
  WS_METHODS.jocaAudioGet,
  WS_METHODS.jocaAudioRead,
  WS_METHODS.jocaScreenCancel,
  WS_METHODS.jocaVirtualSession,
  WS_METHODS.jocaVirtualScreen,
  WS_METHODS.jocaVirtualInput,
  WS_METHODS.scheduledTasksListWebhookDeliveries,
  WS_METHODS.scheduledTasksGetWebhookDelivery,
  WS_METHODS.assetsPersistChatAttachments,
  WS_METHODS.attachmentsCreateUploadUrl,
  WS_METHODS.attachmentsDelete,
  WS_METHODS.providerUploadFeedback,
  WS_METHODS.mcpAppsCallTool,
  WS_METHODS.mcpAppsUpdateModelContext,
  WS_METHODS.serverDeleteAcpRegistrySession,
  WS_METHODS.shellOpenInEditor,
  WS_METHODS.deviceOpen,
  WS_METHODS.deviceClose,
  WS_METHODS.deviceShutdown,
  WS_METHODS.deviceAction,
]);

/** Under another permission, and still written to the database or the assistants' folders. */
const TAMBEM: ReadonlySet<string> = new Set([
  WS_METHODS.jocaAssistantCreate,
  WS_METHODS.jocaAssistantUpdate,
  WS_METHODS.jocaAssistantImageSet,
  WS_METHODS.jocaAssistantDelete,
  WS_METHODS.jocaAssistantImportRetry,
  WS_METHODS.jocaAssistantImportEnd,
  WS_METHODS.jocaAssistantSkillsSet,
  WS_METHODS.jocaAssistantLeave,
  WS_METHODS.jocaAssistantReceive,
  WS_METHODS.jocaAssistantRoutinesStart,
  WS_METHODS.jocaAssistantRoutinesStop,
  WS_METHODS.jocaAssistantFromBackup,
  WS_METHODS.jocaMemoryFolderSet,
  WS_METHODS.jocaMemoryFolderSettle,
  WS_METHODS.jocaSkillInstall,
  WS_METHODS.jocaSkillRemove,
  WS_METHODS.jocaSkillGoBack,
  WS_METHODS.jocaRulesUpdate,
  WS_METHODS.jocaPermissionSet,
  WS_METHODS.jocaChatPermissionRemove,
  WS_METHODS.jocaBudgetSet,
  WS_METHODS.jocaTranslatorSet,
  WS_METHODS.jocaCorrectionForget,
  WS_METHODS.issueTrackersBindProject,
  WS_METHODS.projectCloneStart,
  WS_METHODS.projectCloneRetry,
  // The vault.
  WS_METHODS.jocaVaultHostSet,
  WS_METHODS.jocaVaultCardAdd,
  WS_METHODS.jocaVaultCardUpdate,
  WS_METHODS.jocaVaultCardRemove,
  WS_METHODS.jocaVaultItemSave,
  WS_METHODS.jocaVaultItemRemove,
  WS_METHODS.jocaVaultImportApply,
  WS_METHODS.jocaVaultVersionRestore,
  WS_METHODS.jocaVaultMove,
  WS_METHODS.jocaRecoveryStart,
  WS_METHODS.jocaRecoveryConfirm,
  WS_METHODS.jocaApproverRemove,
]);

export const pedidoPerdiaSe = (method: string): boolean =>
  TAMBEM.has(method) ||
  (!PASSAM.has(method) &&
    (RPC_REQUIRED_SCOPES as Readonly<Record<string, string>>)[method] ===
      AuthOrchestrationOperateScope);

const caminhoReal = (caminho: string) =>
  Effect.promise(() => realpathWithFallback(caminho).catch(() => NodePath.resolve(caminho)));

/** The folders a restore changes: the assistants' under the data folder, and any kept elsewhere. */
const pastasQueMudam = Effect.fnUntraced(function* (baseDir: string) {
  const sql = yield* Effect.serviceOption(SqlClient.SqlClient);
  const secretarias = Option.isNone(sql)
    ? []
    : yield* sql.value<{ readonly pasta: string }>`
        SELECT workspace_root AS pasta FROM assistants
      `.pipe(Effect.orElseSucceed(() => []));
  return yield* Effect.forEach(
    [
      ...PASTAS_DOS_DADOS.map((nome) => NodePath.join(baseDir, nome)),
      ...secretarias.map(({ pasta }) => pasta),
    ],
    caminhoReal,
  );
});

/** The refusal of a change to a file of an assistant, wherever it is made; null for any other file. */
export const recusaDoFicheiro = Effect.fn("JocaCopias.recusaDoFicheiro")(function* (
  caminho: string,
) {
  const recusa = yield* recusaDaReposicao;
  const config = yield* Effect.serviceOption(ServerConfig.ServerConfig);
  if (recusa === null || Option.isNone(config)) return null;
  const plataforma = yield* HostProcess.Platform;
  const real = yield* caminhoReal(caminho);
  return (yield* pastasQueMudam(config.value.baseDir)).some((pasta) =>
    isWithinCanonicalRoot(pasta, real, plataforma),
  )
    ? recusa
    : null;
});

/** What a client asks for, before it runs: null lets it go on. */
export const recusaDoPedido = (method: string, payload: unknown) =>
  pedidoPerdiaSe(method)
    ? recusaDaReposicao
    : method === WS_METHODS.projectsWriteFile && eEscrita(payload)
      ? recusaDoFicheiro(NodePath.resolve(payload.cwd, payload.relativePath))
      : Effect.succeed(null);

/** The tools that write there without a chat command, or that prepare a folder before one. */
const FERRAMENTAS: ReadonlySet<string> = new Set([
  "schedule_task",
  "delete_scheduled_task",
  "run_scheduled_task_now",
  "create_threads",
  "delegate_task",
  "t3_thread_launch",
  "t3_thread_import",
  "t3_project_create",
  "t3_project_update",
  "t3_project_delete",
  "t3_project_clone",
  "t3_widget_set",
  "t3_widget_delete",
  "t3_workflow",
  "joca_project_create",
  "joca_memory",
  "joca_routines",
  "joca_settings_update",
  "joca_assistant_save",
]);

const eEscrita = Schema.is(Schema.Struct({ cwd: Schema.String, relativePath: Schema.String }));

/** The refusal in the person's language, or null when what is written now stays. */
export const recusaDaReposicao = Effect.gen(function* () {
  const config = Option.getOrUndefined(yield* Effect.serviceOption(ServerConfig.ServerConfig));
  if (config === undefined || !faltaReiniciar(config.stateDir)) return null;
  const settings = Option.getOrUndefined(
    yield* Effect.serviceOption(ServerSettings.ServerSettingsService),
  );
  return recusaAteReiniciar(
    settings === undefined
      ? "en"
      : yield* settings.getSettings.pipe(
          Effect.map(linguaDaPessoa),
          Effect.orElseSucceed(() => "en" as const),
        ),
  );
});

/** For every tool of `/mcp`: `recusa` comes from the server, not from the call. */
export const comTravaoDaReposicao =
  <P, A, E, R>(
    nome: string,
    recusa: Effect.Effect<string | null>,
    executar: (payload: P) => Effect.Effect<A, E, R>,
  ) =>
  (payload: P): Effect.Effect<A | McpSchema.CallToolResult, E, R> =>
    FERRAMENTAS.has(nome)
      ? Effect.flatMap(recusa, (text): Effect.Effect<A | McpSchema.CallToolResult, E, R> =>
          text === null
            ? executar(payload)
            : Effect.succeed(
                new McpSchema.CallToolResult({ isError: true, content: [{ type: "text", text }] }),
              ),
        )
      : executar(payload);
