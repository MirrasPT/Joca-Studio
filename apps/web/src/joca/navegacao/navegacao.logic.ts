// Joca Studio — U6: listas dos menus do caminho «projeto / chat» no cabeçalho do chat.
// Projetos na ordem da barra por pastas (`jocaSidebarFolders`: sem projeto primeiro, depois a ordem
// do T3 com os fixados à frente); chats do projeto do mais recente para o mais antigo, com os
// concluídos à parte, como a paleta de comandos os ordena (`sortThreads`).

import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import { sortThreads } from "@t3tools/client-runtime/state/thread-sort";
import { eChatDoBot, type JocaChatDoBotInput } from "@t3tools/contracts";
import { filterVisibleThreadListThreads } from "@t3tools/client-runtime/state/thread-list";
import {
  hasUnseenCompletion,
  resolveThreadListRowStatus,
} from "@t3tools/client-runtime/state/thread-status";
import type { SidebarThreadSortOrder } from "@t3tools/contracts/settings";
import { foldSearchQuery } from "@t3tools/shared/paletteSearch";

import { sidebarThreadAttention } from "../../components/Sidebar.logic";

/** A partir daqui o menu ganha um campo de pesquisa. */
export const NAVEGACAO_PESQUISA_MINIMO = 8;

interface GrupoProjeto {
  readonly isScratch?: true;
  readonly pinned: boolean;
  readonly archived: boolean;
  readonly memberProjectRefs: ReadonlyArray<{
    readonly environmentId: string;
    readonly projectId: string;
  }>;
}

type ChatDoMenu = Parameters<typeof filterVisibleThreadListThreads>[0][number] &
  Parameters<typeof sortThreads>[0][number] &
  Parameters<typeof effectiveSnoozed>[0] &
  Parameters<typeof sidebarThreadAttention>[0] & {
    readonly settledOverride: "settled" | "active" | null;
    readonly bot?: JocaChatDoBotInput["bot"];
  };

/** Projetos arquivados ficam de fora; «sem projeto» primeiro, depois os fixados, depois os outros. */
export function projetosDoMenu<TGrupo extends GrupoProjeto>(grupos: readonly TGrupo[]): TGrupo[] {
  const abertos = grupos.filter((grupo) => !grupo.archived);
  return [
    ...abertos.filter((grupo) => grupo.isScratch === true),
    ...abertos.filter((grupo) => grupo.isScratch !== true && grupo.pinned),
    ...abertos.filter((grupo) => grupo.isScratch !== true && !grupo.pinned),
  ];
}

export function grupoDoProjeto<TGrupo extends GrupoProjeto>(
  grupos: readonly TGrupo[],
  projeto: { readonly environmentId: string; readonly id: string },
): TGrupo | null {
  return (
    grupos.find((grupo) =>
      grupo.memberProjectRefs.some(
        (ref) => ref.environmentId === projeto.environmentId && ref.projectId === projeto.id,
      ),
    ) ?? null
  );
}

/**
 * Os chats que a barra lista no projeto (sem arquivados, sem bots nem tarefas que aparecem debaixo
 * do chat pai), do mais recente para o mais antigo; os concluídos vêm à parte, também por recência.
 * Um bot cujo chat não está nas listas entra nelas.
 */
export function chatsDoProjeto<TChat extends ChatDoMenu>(
  chats: readonly TChat[],
  grupo: GrupoProjeto,
  delegatedUnderParent: ReadonlySet<string>,
  ordem: SidebarThreadSortOrder,
  botsSemPai: ReadonlySet<string> = new Set(),
): { readonly abertos: TChat[]; readonly concluidos: TChat[] } {
  const chaves = new Set(
    grupo.memberProjectRefs.map((ref) => `${ref.environmentId}:${ref.projectId}`),
  );
  const normais = filterVisibleThreadListThreads(chats, {
    scopedProjectKeys: chaves,
    delegatedUnderParent,
  }).filter((chat) => !eChatDoBot(chat) || botsSemPai.has(`${chat.environmentId}:${chat.id}`));
  const ordenados = sortThreads(normais, ordem, sidebarThreadAttention);
  return {
    abertos: ordenados.filter((chat) => chat.settledOverride !== "settled"),
    concluidos: ordenados.filter((chat) => chat.settledOverride === "settled"),
  };
}

/**
 * O chat que abre ao escolher um projeto: o mais recente que não está concluído nem adiado, como a
 * paleta de comandos faz ao escolher um projeto (`openProjectFromSearch`). `null` → novo chat.
 */
export function chatParaAbrir<TChat extends ChatDoMenu>(
  chats: readonly TChat[],
  grupo: GrupoProjeto,
  delegatedUnderParent: ReadonlySet<string>,
  ordem: SidebarThreadSortOrder,
  agora: string,
): TChat | null {
  return (
    chatsDoProjeto(chats, grupo, delegatedUnderParent, ordem).abertos.find(
      (chat) => !effectiveSnoozed(chat, { now: agora }),
    ) ?? null
  );
}

export function filtrarPorTexto<T>(
  itens: readonly T[],
  pesquisa: string,
  texto: (item: T) => string,
): readonly T[] {
  const alvo = foldSearchQuery(pesquisa);
  if (alvo.length === 0) return itens;
  return itens.filter((item) => foldSearchQuery(texto(item)).includes(alvo));
}

// JOCA: U6-ESTADOS — as cores do menu: à espera de mim, por ler, a trabalhar, parado (e lido).
export type EstadoDoChat = "espera" | "porLer" | "trabalhar" | "parado";

type ChatComEstado = Parameters<typeof resolveThreadListRowStatus>[0];

/** A mesma regra da barra lateral, reduzida a quatro estados. */
export function estadoDoChat(chat: ChatComEstado): EstadoDoChat {
  switch (resolveThreadListRowStatus(chat)) {
    case "approval":
    case "input":
    case "action":
    case "request":
    case "failed":
    case "limited":
      return "espera";
    case "preparing":
    case "working":
      return "trabalhar";
    case "waiting":
      return chat.runtime?.status === "running" ? "trabalhar" : "parado";
    case "ready":
      return hasUnseenCompletion(chat) ? "porLer" : "parado";
    // A máquina do chat não responde: não trabalha nem espera por mim.
    case "connecting":
    case "reconnecting":
    case "offline":
      return "parado";
  }
}

export function contarEstados(chats: ReadonlyArray<ChatComEstado>): Record<EstadoDoChat, number> {
  const contagem: Record<EstadoDoChat, number> = { espera: 0, porLer: 0, trabalhar: 0, parado: 0 };
  for (const chat of chats) contagem[estadoDoChat(chat)] += 1;
  return contagem;
}
