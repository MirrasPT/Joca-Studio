// Joca Studio — a ordem das pastas, igual no computador (barra por pastas, A1) e no Início do
// telemóvel (M-INICIO): soltos («Sem projeto») primeiro, por atenção; depois os projetos na ordem
// recebida, com os chats na ordem manual (BARRA-CHATS: `activeOrderKey`, igual em todos os
// aparelhos; um chat novo entra no topo) e os chats do bot à parte, num grupo no fim.

import {
  eChatDoBot,
  type JocaChatDoBotInput,
  type OrchestrationV2AppThreadLineage,
} from "@t3tools/contracts";

import { planPinnedReorder, sortActiveThreadsByOrderKey } from "./threadSort.ts";

/** JOCA OS `attentionRank`: waiting on the owner 2, working 1, anything else 0. */
export function jocaAttentionRank(status: string): 0 | 1 | 2 {
  if (status === "approval" || status === "input" || status === "request") return 2;
  if (status === "preparing" || status === "working" || status === "waiting") return 1;
  return 0;
}

interface JocaFolderGroup {
  readonly isScratch?: boolean;
  readonly memberProjectRefs: ReadonlyArray<{
    readonly environmentId: string;
    readonly projectId: string;
  }>;
}

interface JocaFolderThread {
  readonly environmentId: string;
  readonly projectId: string;
  readonly id: string;
  readonly createdAt: string;
  readonly unsettledAt?: string | null | undefined;
  readonly activeOrderKey?: string | null | undefined;
  readonly lineage: OrchestrationV2AppThreadLineage;
  readonly bot?: JocaChatDoBotInput["bot"];
}

/**
 * The No project folder first, then the other groups in their order. Threads in `sort`'s order,
 * or the manual order; loose ones by attention. Bot chats leave `threads` for `botThreads`, in the
 * manual order. A group with no threads keeps its folder only when `keepEmpty` says so; a thread
 * whose project is in no group is left out.
 */
export function jocaFolders<TGroup extends JocaFolderGroup, TThread extends JocaFolderThread>(
  groups: readonly TGroup[],
  threads: readonly TThread[],
  options: {
    readonly keepEmpty: (group: TGroup) => boolean;
    readonly attention: (thread: TThread) => number;
    // JOCA: ordenacao-sidebar — the order chosen in the sidebar; without it, the manual order.
    readonly sort?: ((threads: readonly TThread[]) => TThread[]) | undefined;
  },
): Array<{ group: TGroup; threads: TThread[]; botThreads: TThread[] }> {
  const folders = [
    ...groups.filter((group) => group.isScratch === true),
    ...groups.filter((group) => group.isScratch !== true),
  ].map((group) => ({ group, threads: [] as TThread[], botThreads: [] as TThread[] }));
  const folderByProject = new Map<string, (typeof folders)[number]>();
  for (const folder of folders) {
    for (const ref of folder.group.memberProjectRefs) {
      folderByProject.set(`${ref.environmentId}:${ref.projectId}`, folder);
    }
  }
  const normais: TThread[] = [];
  const doBot: TThread[] = [];
  for (const thread of threads) (eChatDoBot(thread) ? doBot : normais).push(thread);
  for (const thread of options.sort?.(normais) ?? jocaOrdemManual(normais)) {
    folderByProject.get(`${thread.environmentId}:${thread.projectId}`)?.threads.push(thread);
  }
  for (const thread of jocaOrdemManual(doBot)) {
    folderByProject.get(`${thread.environmentId}:${thread.projectId}`)?.botThreads.push(thread);
  }
  return folders
    .filter(
      (folder) =>
        folder.threads.length > 0 ||
        folder.botThreads.length > 0 ||
        options.keepEmpty(folder.group),
    )
    .map((folder) =>
      folder.group.isScratch === true
        ? {
            ...folder,
            threads: folder.threads.sort(
              (left, right) => options.attention(right) - options.attention(left),
            ),
          }
        : folder,
    );
}

export interface JocaChatOrdenavel {
  readonly environmentId: string;
  readonly id: string;
  readonly createdAt: string;
  readonly unsettledAt?: string | null | undefined;
  readonly activeOrderKey?: string | null | undefined;
}

/** The T3's manual order of active threads: the stored key, else the implied one (newest on top). */
export function jocaOrdemManual<T extends JocaChatOrdenavel>(chats: readonly T[]): T[] {
  return sortActiveThreadsByOrderKey(chats);
}

export const jocaChaveDoChat = (chat: {
  readonly environmentId: string;
  readonly id: string;
}): string => `${chat.environmentId}:${chat.id}`;

export type JocaDestinoNaPasta =
  | "up"
  | "down"
  | { readonly alvo: string; readonly lado: "before" | "after" };

/**
 * Plans a move inside one folder against the STORED keys (`planPinnedReorder`): the first move in a
 * folder with no keys writes one to every chat, later ones only the moved chat. Null = refuse: the
 * chat is missing, nothing changes, the move leaves the folder, or a chat to write is not in
 * `gravaveis` (its machine cannot take the command now).
 */
export function jocaPlanoNaPasta(input: {
  readonly ordenados: readonly JocaChatOrdenavel[];
  readonly movido: string;
  readonly destino: JocaDestinoNaPasta;
  readonly gravaveis: ReadonlySet<string>;
}): ReadonlyArray<{ readonly chave: string; readonly orderKey: string }> | null {
  const chaves = input.ordenados.map(jocaChaveDoChat);
  const de = chaves.indexOf(input.movido);
  if (de === -1) return null;
  const resto = chaves.filter((chave) => chave !== input.movido);
  const destino = input.destino;
  let para: number;
  if (destino === "up") para = de - 1;
  else if (destino === "down") para = de + 1;
  else {
    const alvo = resto.indexOf(destino.alvo);
    if (alvo === -1) return null;
    para = destino.lado === "before" ? alvo : alvo + 1;
  }
  if (para < 0 || para > resto.length || para === de) return null;
  const plano = planPinnedReorder({
    orderedIds: [...resto.slice(0, para), input.movido, ...resto.slice(para)],
    keysById: new Map(
      input.ordenados.map((chat) => [jocaChaveDoChat(chat), chat.activeOrderKey ?? null]),
    ),
    movedId: input.movido,
  });
  if (plano.length === 0 || plano.some(({ id }) => !input.gravaveis.has(id))) return null;
  return plano.map(({ id, orderKey }) => ({ chave: id, orderKey }));
}

export interface JocaContagemDoBot {
  readonly total: number;
  readonly aTrabalhar: number;
  readonly aEspera: number;
  readonly comErro: number;
}

/** Counts a folder's bot chats by status, for the group's label. */
export function jocaContagemDoBot(estados: ReadonlyArray<string>): JocaContagemDoBot {
  let aTrabalhar = 0;
  let aEspera = 0;
  let comErro = 0;
  for (const estado of estados) {
    const rank = jocaAttentionRank(estado);
    if (rank === 1) aTrabalhar += 1;
    if (rank === 2) aEspera += 1;
    if (estado === "failed" || estado === "limited") comErro += 1;
  }
  return { total: estados.length, aTrabalhar, aEspera, comErro };
}
