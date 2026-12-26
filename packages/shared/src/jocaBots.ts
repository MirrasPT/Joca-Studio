import { type OrchestrationV2ThreadShell, ThreadId } from "@t3tools/contracts";

import { backgroundWorkHoldsCompletion } from "./orchestrationV2PendingBackgroundWork.ts";

/** The chat a subagent is promoted to. Fixed per subagent, so promoting it twice makes one chat. */
export const idDaCopiaDoBot = (subagente: ThreadId) => ThreadId.make(`joca-bot:copia:${subagente}`);

/** Bots with work left under one top chat, the bots of its bots included. */
export const JOCA_BOTS_MAXIMO = 20;
/** A chat's bot, its bot, and that one's. */
export const JOCA_BOTS_NIVEIS = 3;

const PARADO = new Set<OrchestrationV2ThreadShell["status"]>([
  "idle",
  "completed",
  "interrupted",
  "failed",
  "cancelled",
  "rolled_back",
]);

/** What the bot left running and is not waiting for, such as a dev server. */
export const oQueFicouLigado = (
  shell: Pick<OrchestrationV2ThreadShell, "pendingBackgroundTasks">,
): ReadonlyArray<string> =>
  (shell.pendingBackgroundTasks ?? [])
    .filter((tarefa) => !backgroundWorkHoldsCompletion([tarefa]))
    .map(({ command, description, taskId }) => description ?? command ?? taskId);

/**
 * A turn, a queued message, work it waits for or a question left: stopping it now would lose work.
 */
export const botOcupado = (
  shell: Pick<
    OrchestrationV2ThreadShell,
    "activeRunId" | "handoffBlocked" | "pendingBackgroundTasks" | "pendingRuntimeRequest" | "status"
  >,
): boolean =>
  shell.activeRunId !== null ||
  // Queued messages too, which the active run leaves out.
  shell.handoffBlocked === true ||
  shell.pendingRuntimeRequest !== null ||
  backgroundWorkHoldsCompletion(shell.pendingBackgroundTasks ?? []) ||
  !PARADO.has(shell.status);
