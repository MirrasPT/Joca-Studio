import {
  AssistantId,
  type OrchestrationV2AppThread,
  type OrchestrationV2BotOrigin,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

const encodePayload = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
const EM = "2026-12-01T10:00:00.000Z";
const FIO = {
  createdBy: "user",
  creationSource: "web",
  title: "Chat",
  providerInstanceId: "claudeAgent",
  modelSelection: { instanceId: "claudeAgent", model: "claude" },
  runtimeMode: "full-access",
  interactionMode: "default",
  branch: null,
  worktreePath: null,
  activeProviderThreadId: null,
  forkedFrom: null,
  createdAt: EM,
  updatedAt: EM,
  archivedAt: null,
  deletedAt: null,
};

/** A chat with what `autoridadeDoFio` reads and what `ProjectionStore` needs to decode it. */
export const comFioDeTeste = Effect.fn("comFioDeTeste")(function* (fio: {
  readonly threadId: ThreadId;
  readonly projectId: ProjectId;
  readonly bot?: OrchestrationV2BotOrigin;
  readonly subagentOf?: ThreadId;
}) {
  const sql = yield* SqlClient.SqlClient;
  const lineage: OrchestrationV2AppThread["lineage"] = {
    parentThreadId: fio.subagentOf ?? null,
    relationshipToParent: fio.subagentOf === undefined ? null : "subagent",
    rootThreadId: fio.subagentOf ?? fio.threadId,
  };
  yield* sql`
    INSERT INTO orchestration_v2_projection_threads (
      thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
      created_at, updated_at, payload_json
    ) VALUES (
      ${fio.threadId}, ${fio.projectId}, 'Chat', 'claudeAgent', 'full-access', 'default',
      ${EM}, ${EM}, ${yield* encodePayload({ ...FIO, id: fio.threadId, projectId: fio.projectId, lineage, bot: fio.bot })}
    )
  `;
  return fio.threadId;
});

/** A ready assistant with its folder's project and its permanent chat, in a migrated database. */
export const comAssistenteDeTeste = Effect.fn("comAssistenteDeTeste")(function* (
  chave = "a",
  extra: { readonly name?: string; readonly origin?: "created" | "legacy" | "restored" } = {},
) {
  const sql = yield* SqlClient.SqlClient;
  const assistente = {
    assistantId: AssistantId.make(`assistant-${chave}`),
    projectId: ProjectId.make(`project:assistant-${chave}`),
    mainThreadId: ThreadId.make(`thread:assistant-${chave}`),
  };
  yield* comFioDeTeste({ threadId: assistente.mainThreadId, projectId: assistente.projectId });
  yield* sql`
    INSERT INTO assistants (
      assistant_id, name, state, origin, workspace_root, project_id, main_thread_id,
      created_at, updated_at
    ) VALUES (
      ${assistente.assistantId}, ${extra.name ?? `Assistant ${chave}`}, 'ready',
      ${extra.origin ?? "created"}, ${`C:\\Users\\dev\\assistentes\\${chave}`},
      ${assistente.projectId}, ${assistente.mainThreadId}, ${EM}, ${EM}
    )
  `;
  return assistente;
});
