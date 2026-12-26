// Joca Studio — Arquivo (pedido do dono, 18 nov): o ecrã «Arquivo» mostra os projetos arquivados
// e os chats arquivados (soltos e por projeto), com pesquisa e separadores. Lógica pura.

import { foldSearchQuery } from "@t3tools/shared/paletteSearch";

export interface ProjetoDoArquivo {
  readonly environmentId: string;
  readonly id: string;
  readonly title?: string;
  readonly archivedAt?: string | null | undefined;
  readonly isScratch?: true;
}

export interface ChatDoArquivo {
  readonly environmentId: string;
  readonly id: string;
  readonly projectId: string;
  readonly title?: string;
  readonly archivedAt: string | null;
  readonly createdAt: string;
}

export interface GrupoDoArquivo<P extends ProjetoDoArquivo, C extends ChatDoArquivo> {
  readonly chave: string;
  readonly projeto: P;
  readonly membros: P[];
  readonly chats: C[];
  readonly arquivado: boolean;
}

const chave = (environmentId: string, id: string) => `${environmentId}:${id}`;
const quando = (chat: ChatDoArquivo) => chat.archivedAt ?? chat.createdAt;

function maisRecentePrimeiro(a: ChatDoArquivo, b: ChatDoArquivo): number {
  return quando(b).localeCompare(quando(a)) || b.id.localeCompare(a.id);
}

/**
 * Chats de projetos «soltos» (ou de projetos que já não existem) vão para `soltos`; cada projeto
 * arquivado aparece mesmo sem chats, e um projeto aberto só aparece se tiver chats arquivados.
 * `raizDe` junta o mesmo projeto de várias máquinas num só grupo (JOCA: MULTI-PC), com todos os
 * `membros`. Tudo do mais recente para o mais antigo.
 */
export function organizarArquivo<P extends ProjetoDoArquivo, C extends ChatDoArquivo>(
  projetos: readonly P[],
  chats: readonly C[],
  raizDe: (projeto: P) => P | undefined = () => undefined,
): { soltos: C[]; projetos: Array<GrupoDoArquivo<P, C>> } {
  const porChave = new Map(
    projetos.map((projeto) => [chave(projeto.environmentId, projeto.id), projeto]),
  );
  const chaveDoGrupo = (projeto: P) => {
    const raiz = raizDe(projeto) ?? projeto;
    return chave(raiz.environmentId, raiz.id);
  };
  const soltos: C[] = [];
  const chatsPorGrupo = new Map<string, C[]>();
  for (const chat of chats) {
    const projeto = porChave.get(chave(chat.environmentId, chat.projectId));
    if (projeto === undefined || projeto.isScratch === true) {
      soltos.push(chat);
      continue;
    }
    const key = chaveDoGrupo(projeto);
    const lista = chatsPorGrupo.get(key);
    if (lista) lista.push(chat);
    else chatsPorGrupo.set(key, [chat]);
  }
  const membrosPorGrupo = new Map<string, P[]>();
  for (const projeto of projetos) {
    if (projeto.isScratch === true) continue;
    const key = chaveDoGrupo(projeto);
    const membros = membrosPorGrupo.get(key);
    if (membros) membros.push(projeto);
    else membrosPorGrupo.set(key, [projeto]);
  }
  const grupos = [...membrosPorGrupo]
    .map(([key, membros]): GrupoDoArquivo<P, C> => {
      const projeto = porChave.get(key) ?? membros[0]!;
      return {
        chave: `projeto:${projeto.environmentId}:${projeto.id}`,
        projeto,
        membros,
        chats: (chatsPorGrupo.get(key) ?? []).toSorted(maisRecentePrimeiro),
        arquivado: membros.some((membro) => (membro.archivedAt ?? null) !== null),
      };
    })
    .filter(({ arquivado, chats: lista }) => arquivado || lista.length > 0);
  const recencia = ({ membros, chats: lista }: GrupoDoArquivo<P, C>) => {
    const doChat = lista[0] === undefined ? "" : quando(lista[0]);
    const doProjeto = membros
      .map((membro) => membro.archivedAt ?? "")
      .reduce((a, b) => (a > b ? a : b), "");
    return doChat > doProjeto ? doChat : doProjeto;
  };
  return {
    soltos: soltos.toSorted(maisRecentePrimeiro),
    projetos: grupos.toSorted(
      (a, b) => recencia(b).localeCompare(recencia(a)) || a.projeto.id.localeCompare(b.projeto.id),
    ),
  };
}

function corresponde(texto: string | undefined, alvo: string): boolean {
  return texto !== undefined && foldSearchQuery(texto).includes(alvo);
}

/** Tab «Projetos»: só projetos arquivados, filtrados pelo nome (ou pelos nomes dos chats quando há pesquisa). */
export function filtrarProjetosArquivados<P extends ProjetoDoArquivo, C extends ChatDoArquivo>(
  grupos: readonly GrupoDoArquivo<P, C>[],
  pesquisa: string,
): Array<GrupoDoArquivo<P, C>> {
  const alvo = foldSearchQuery(pesquisa);
  return grupos.filter((grupo) => {
    if (!grupo.arquivado) return false;
    if (alvo.length === 0) return true;
    return corresponde(grupo.projeto.title, alvo);
  });
}

/**
 * Tab «Chats»: chats soltos e grupos de projetos com chats arquivados (ou o projeto focado vindo
 * da tab «Projetos»). Quando o nome do projeto corresponde à pesquisa, entram todos os seus chats.
 */
export function filtrarChatsArquivados<P extends ProjetoDoArquivo, C extends ChatDoArquivo>(
  arquivo: { readonly soltos: readonly C[]; readonly projetos: readonly GrupoDoArquivo<P, C>[] },
  pesquisa: string,
  chaveFocada: string | null = null,
): { soltos: C[]; projetos: Array<GrupoDoArquivo<P, C>> } {
  const alvo = foldSearchQuery(pesquisa);
  if (alvo.length === 0) {
    return {
      soltos: [...arquivo.soltos],
      projetos: arquivo.projetos.filter(
        (grupo) => grupo.chats.length > 0 || grupo.chave === chaveFocada,
      ),
    };
  }
  const soltos = arquivo.soltos.filter((chat) => corresponde(chat.title, alvo));
  const projetos: Array<GrupoDoArquivo<P, C>> = [];
  for (const grupo of arquivo.projetos) {
    if (grupo.chats.length === 0 && grupo.chave !== chaveFocada) continue;
    if (corresponde(grupo.projeto.title, alvo)) {
      projetos.push(grupo);
      continue;
    }
    const chatsFiltrados = grupo.chats.filter((chat) => corresponde(chat.title, alvo));
    if (chatsFiltrados.length > 0) {
      projetos.push({ ...grupo, chats: chatsFiltrados });
    }
  }
  return { soltos, projetos };
}
