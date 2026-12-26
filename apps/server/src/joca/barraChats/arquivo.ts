// JOCA: BARRA-CHATS — quando um chat do bot acabou bem e pode ir sozinho para o Arquivo.
import {
  eChatDoBot,
  JOCA_BOT_ARQUIVO_ESPERA_MS,
  type OrchestrationV2ThreadShell,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

/**
 * A bot chat whose last run finished well at least a day ago, with nothing waiting on the
 * owner, never archived by us for that run (the owner unarchiving it keeps it until a new run).
 */
export const deveArquivarSozinho = (
  shell: OrchestrationV2ThreadShell,
  contexto: {
    readonly agoraMs: number;
    readonly jaArquivados: ReadonlyArray<{ readonly threadId: string; readonly runId: string }>;
  },
): boolean => {
  const fim = shell.latestRunCompletedAt ?? null;
  const runId = shell.latestRunId;
  return (
    eChatDoBot(shell) &&
    shell.latestUserAuthoredMessageAt == null &&
    shell.archivedAt === null &&
    shell.deletedAt === null &&
    shell.pinnedAt == null &&
    shell.status === "completed" &&
    shell.activeRunId === null &&
    shell.pendingRuntimeRequest === null &&
    !shell.hasActionableProposedPlan &&
    (shell.pendingGuestMessageCount ?? 0) === 0 &&
    (shell.pendingBackgroundTasks?.length ?? 0) === 0 &&
    shell.blockedOnThreadWait !== true &&
    (shell.lastErrorClass ?? null) === null &&
    fim !== null &&
    runId !== null &&
    contexto.agoraMs - DateTime.toEpochMillis(fim) >= JOCA_BOT_ARQUIVO_ESPERA_MS &&
    !contexto.jaArquivados.some(
      (entrada) => entrada.threadId === shell.id && entrada.runId === runId,
    )
  );
};
