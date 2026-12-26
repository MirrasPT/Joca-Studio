import type {
  AssistantId,
  JocaProactivity,
  OrchestrationV2ConversationMessage,
  ProjectId,
  ScheduledTask,
  ScheduledTaskId,
  ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import type { ScheduledTaskService } from "../../../scheduledTasks/ScheduledTaskService.ts";

/** Whose routine it is: where its news goes, and the folder where it may only read. */
export interface Dono {
  /** Null: from before assistants. */
  readonly assistantId: AssistantId | null;
  readonly nome: string;
  readonly projectId: ProjectId;
  readonly pasta: string | null;
  readonly chat: { readonly projectId: ProjectId; readonly threadId: ThreadId } | null;
  readonly importado: boolean;
  /** Null: nothing chosen on the assistant's own page. */
  readonly proatividade: JocaProactivity | null;
}

/**
 * Whether the message that started a run came from a routine, or from what goes on after it in the
 * chat of one. The routines hand over that run's result, so the bots leave it alone.
 */
export const eDaRotina = (
  pedido: Pick<OrchestrationV2ConversationMessage, "scheduledTaskId" | "createdBy"> | undefined,
  oChatTemRotina: boolean,
) => pedido?.scheduledTaskId !== undefined || (oChatTemRotina && pedido?.createdBy !== "user");

/**
 * The routine the message that started a run belongs to, even when its task is already gone. What
 * goes on by itself in the chat of a routine belongs to the one that ran there last.
 */
export const rotinaDoPedido = (
  pedido: Parameters<typeof eDaRotina>[0],
  tasks: ReadonlyArray<ScheduledTask>,
  threadId: ThreadId,
): { readonly id: ScheduledTaskId; readonly task: ScheduledTask | undefined } | null => {
  const doChat = tasks
    .filter((task) => task.threadId === threadId && task.delivery !== "message")
    .toSorted((a, b) => (b.lastRunAt ?? "").localeCompare(a.lastRunAt ?? ""))[0];
  if (!eDaRotina(pedido, doChat !== undefined)) return null;
  const id = pedido?.scheduledTaskId ?? doChat?.id;
  return id === undefined ? null : { id, task: tasks.find((task) => task.id === id) };
};

/** `null` asks for the assistant brought from the previous app. */
export const procurarDono = Effect.fnUntraced(function* (
  scheduledTasks: ScheduledTaskService["Service"],
  assistantId: AssistantId | null,
) {
  const assistente = (yield* scheduledTasks.assistants()).find((item) =>
    assistantId === null ? item.imported : item.assistantId === assistantId,
  );
  if (assistente === undefined || assistente.projectId === null) return null;
  const { projectId, mainThreadId } = assistente;
  return {
    assistantId: assistente.assistantId,
    nome: assistente.name,
    projectId,
    pasta: assistente.workspaceRoot,
    chat: mainThreadId === null ? null : { projectId, threadId: mainThreadId },
    importado: assistente.imported,
    proatividade: assistente.proactivity,
  } satisfies Dono;
});
