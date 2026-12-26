// Joca Studio — ASSIST: o chat do JOCA não se guarda, deriva-se do estado do servidor: é o chat de topo mais
// antigo, aberto, do projeto cuja pasta é a `jocaWorkspaceRoot` do ambiente da casa (a máquina do cofre,
// MOVEL-JOCA). A janela principal e a flutuante leem o mesmo estado e chegam ao mesmo chat sem partilharem
// definições (que no desktop são gravadas por janela).
import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { escolherChatDoJoca, projetoDoJoca } from "@t3tools/client-runtime/state/joca-casa";
import type { OrchestrationV2Actor, ScopedThreadRef } from "@t3tools/contracts";

import { useProjects, useQuietThreadShells, useServerConfigs } from "../../state/entities";
import { ambienteDoJocaAtom } from "./casa";

export { escolherChatDoJoca, projetoDoJoca };

/** Menos de 4 px entre premir e largar é um clique; mais do que isso foi arrastar a janela. */
export function foiClique(dx: number, dy: number): boolean {
  return Math.hypot(dx, dy) < 4;
}

function useRaizDoJoca() {
  const environmentId = useAtomValue(ambienteDoJocaAtom);
  const configs = useServerConfigs();
  const root =
    environmentId === null ? null : (configs.get(environmentId)?.jocaWorkspaceRoot ?? null);
  return { environmentId, root };
}

export function useChatDoJoca() {
  const { environmentId, root } = useRaizDoJoca();
  const projeto = projetoDoJoca(useProjects(), environmentId, root);
  const escolhido = escolherChatDoJoca(useQuietThreadShells(), projeto);
  const chat: ScopedThreadRef | null =
    escolhido === null ? null : scopeThreadRef(escolhido.environmentId, escolhido.id);
  return { environmentId, root, projeto, chat };
}

/**
 * JOCA-V2: o turno em curso começou numa mensagem do sistema (resumo de trabalhador, rotina). No chat
 * do JOCA o dono passa-lhe sempre à frente: a mensagem dele entra no turno em vez de ficar na fila.
 */
export function turnoDoSistema(
  projection: {
    readonly runs: ReadonlyArray<{ readonly id: string; readonly userMessageId: string }>;
    readonly messages: ReadonlyArray<{
      readonly id: string;
      readonly createdBy: OrchestrationV2Actor;
    }>;
  } | null,
  activeRunId: string | null | undefined,
): boolean {
  const run = projection?.runs.find((candidato) => candidato.id === activeRunId);
  if (run === undefined) return false;
  return (
    projection?.messages.some(
      (message) => message.id === run.userMessageId && message.createdBy === "system",
    ) === true
  );
}
