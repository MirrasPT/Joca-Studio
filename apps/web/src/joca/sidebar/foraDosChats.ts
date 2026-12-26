import { useAtomValue } from "@effect/atom-react";
import { parseThreadKey } from "@t3tools/client-runtime/state/entities";
import { projetoDoJoca } from "@t3tools/client-runtime/state/joca-casa";
import {
  isJocaAssistantProject,
  type JocaAssistantFolder,
  jocaFolderChatsAreListed,
  type JocaMachineNotice,
} from "@t3tools/client-runtime/state/joca-assistentes-ao-vivo";
import {
  eChatDoBot,
  type EnvironmentId,
  type JocaChatDoBotInput,
  type ScopedThreadRef,
  type ThreadId,
} from "@t3tools/contracts";
import {
  filterVisibleThreadListThreads,
  type VisibleThreadListThread,
} from "@t3tools/client-runtime/state/thread-list";
import { idDaCopiaDoBot } from "@t3tools/shared/jocaBots";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";

import { appAtomRegistry } from "../../rpc/atomRegistry";
import { readProjects, useProjects } from "../../state/entities";
import { environmentPresentations, environmentSummaries } from "../../state/presentation";
import { environmentProjects } from "../../state/projects";
import { serverEnvironment } from "../../state/server";
import { bots } from "../bots/estado";
import { leituraDaMaquinaAtom, listaDosAssistentesAtom } from "../assistentes/dados";
import { estadoDoChat } from "../navegacao/navegacao.logic";

const chave = (environmentId: string, id: string) => `${environmentId}:${id}`;
const assistentesDaMaquina = (get: Atom.AtomContext, environmentId: EnvironmentId) =>
  get(leituraDaMaquinaAtom(environmentId))?.snapshot?.assistants ?? null;
const mesmos = (a: ReadonlyArray<string>, b: ReadonlyArray<string>) =>
  a.length === b.length && a.every((id) => b.includes(id));

interface Projeto {
  readonly environmentId: EnvironmentId;
  readonly id: string;
  readonly workspaceRoot: string;
}

/**
 * The projects that are an assistant's folder. The server names them with its configuration, before
 * the lists arrive; the live list adds the one just created, and an older server only says the folder.
 * Once an assistant's, always one: the live list drops it when the assistant is deleted, and the
 * configuration only comes again with the next connection.
 */
export const projetosDosAssistentes = <T extends Projeto>(
  anteriores: ReadonlyArray<string>,
  projetos: ReadonlyArray<T>,
  ler: (environmentId: EnvironmentId) => {
    readonly ids: ReadonlyArray<string>;
    readonly pasta: string | undefined;
    readonly assistentes: ReadonlyArray<JocaAssistantFolder> | null;
  },
): ReadonlyArray<string> =>
  projetos.flatMap((projeto) => {
    const { environmentId, id } = projeto;
    const { assistentes, ids, pasta } = ler(environmentId);
    return anteriores.includes(chave(environmentId, id)) ||
      ids.includes(id) ||
      // Known from the moment its creation starts, before the project itself arrives.
      assistentes?.some((assistente) => isJocaAssistantProject(assistente, projeto)) === true ||
      projetoDoJoca([projeto], environmentId, pasta) !== null
      ? [chave(environmentId, id)]
      : [];
  });

const projetosDosAssistentesAtom = Atom.make((get): ReadonlyArray<string> => {
  const configs = get(environmentPresentations.serverConfigsAtom);
  return projetosDosAssistentes(
    Option.getOrElse(get.self<ReadonlyArray<string>>(), () => []),
    get(environmentProjects.projectsAtom),
    (environmentId) => ({
      ids: configs.get(environmentId)?.jocaAssistantProjectIds ?? [],
      pasta: configs.get(environmentId)?.jocaWorkspaceRoot,
      assistentes: assistentesDaMaquina(get, environmentId),
    }),
  );
}).pipe(
  // The sidebar always reads it, but what it remembers can't depend on that.
  Atom.keepAlive,
  Atom.withEquality<ReadonlyArray<string>>(mesmos),
  Atom.withLabel("joca:barra:projetos-dos-assistentes"),
);

const chatsPermanentesAtom = Atom.make((get): ReadonlyArray<string> =>
  get(environmentSummaries.identitiesAtom).flatMap(({ environmentId }) =>
    (assistentesDaMaquina(get, environmentId) ?? []).flatMap(({ mainThreadId }) =>
      mainThreadId === null ? [] : [chave(environmentId, mainThreadId)],
    ),
  ),
).pipe(
  Atom.withEquality<ReadonlyArray<string>>(mesmos),
  Atom.withLabel("joca:barra:chats-permanentes"),
);

/**
 * The assistants' folders where every chat is accounted for: which one is permanent and which are a
 * routine's. Only there can any other chat show without the permanent one flashing first. With its
 * list out of reach nothing else is coming, so all of them show rather than none.
 */
export const pastasSabidas = <T extends Projeto>(
  projetos: ReadonlyArray<T>,
  dosAssistentes: ReadonlyArray<string>,
  ler: (environmentId: EnvironmentId) => {
    readonly aviso: JocaMachineNotice | null;
    readonly assistentes: ReadonlyArray<JocaAssistantFolder> | null;
    /** Also when the machine is off, and they won't be. */
    readonly rotinasLidas: boolean;
  },
): ReadonlyArray<string> =>
  projetos.flatMap((projeto) => {
    const { environmentId, id } = projeto;
    if (!dosAssistentes.includes(chave(environmentId, id))) return [];
    const { assistentes, aviso, rotinasLidas } = ler(environmentId);
    return rotinasLidas && jocaFolderChatsAreListed(aviso, assistentes, projeto)
      ? [chave(environmentId, id)]
      : [];
  });

const pastasSabidasAtom = Atom.make((get) => {
  const maquinas = new Map(
    get(listaDosAssistentesAtom).maquinas.map((maquina) => [maquina.environmentId, maquina]),
  );
  return pastasSabidas(
    get(environmentProjects.projectsAtom),
    get(projetosDosAssistentesAtom),
    (environmentId) => {
      const maquina = maquinas.get(environmentId);
      return {
        aviso: maquina?.aviso ?? null,
        assistentes: assistentesDaMaquina(get, environmentId),
        rotinasLidas:
          maquina?.ligada === false ||
          !AsyncResult.isInitial(
            get(serverEnvironment.scheduledTasksLive({ environmentId, input: {} })),
          ),
      };
    },
  );
}).pipe(
  Atom.withEquality<ReadonlyArray<string>>(mesmos),
  Atom.withLabel("joca:barra:pastas-sabidas"),
);

const botsSemPaiAtom = Atom.map(
  bots.orphansAtom,
  (chaves): ReadonlySet<string> =>
    new Set(
      chaves.map((key) => {
        const { environmentId, threadId } = parseThreadKey(key);
        return chave(environmentId, threadId);
      }),
    ),
).pipe(Atom.withLabel("joca:barra:bots-sem-pai"));

export const useProjetosDosAssistentes = () => useAtomValue(projetosDosAssistentesAtom);
/** Whether this project is an assistant's folder, which has a page instead of project settings. */
export const ePastaDeAssistente = (environmentId: string, projectId: string): boolean =>
  appAtomRegistry.get(projetosDosAssistentesAtom).includes(chave(environmentId, projectId));
/** A new chat never starts in an assistant's folder just because its chat is the open one. */
export const foraDosAssistentes = <
  T extends { readonly environmentId: string; readonly projectId: string },
>(
  chat: T | null | undefined,
): T | null =>
  chat == null ||
  appAtomRegistry
    .get(projetosDosAssistentesAtom)
    .includes(chave(chat.environmentId, chat.projectId))
    ? null
    : chat;

/** The projects a person picks from or manages: an assistant's folder has its own page. */
export const useProjetosDaPessoa = () =>
  semProjetosDeAssistentes(useProjects(), useProjetosDosAssistentes());
export const lerProjetosDaPessoa = () =>
  semProjetosDeAssistentes(readProjects(), appAtomRegistry.get(projetosDosAssistentesAtom));
export const useDosAssistentes = () => ({
  projetos: useProjetosDosAssistentes(),
  permanentes: useAtomValue(chatsPermanentesAtom),
  sabidas: useAtomValue(pastasSabidasAtom),
  botsSemPai: useAtomValue(botsSemPaiAtom),
});

/** Whether this bot is listed by itself, so its row says whose bot it is. */
export const useBotSemPai = (ref: ScopedThreadRef): boolean =>
  useAtomValue(botsSemPaiAtom, (chaves) => chaves.has(chave(ref.environmentId, ref.threadId)));

export function semProjetosDeAssistentes<
  T extends { readonly environmentId: string; readonly id: string },
>(projetos: ReadonlyArray<T>, dosAssistentes: ReadonlyArray<string>): ReadonlyArray<T> {
  return dosAssistentes.length === 0
    ? projetos
    : projetos.filter(
        ({ environmentId, id }) => !dosAssistentes.includes(chave(environmentId, id)),
      );
}

/** The assistants' folders that hold a listed chat, such as a bot of theirs that became one. */
export const projetosComChats = <T extends { readonly environmentId: string; readonly id: string }>(
  projetos: ReadonlyArray<T>,
  dosAssistentes: ReadonlyArray<string>,
  chats: ReadonlyArray<{ readonly environmentId: string; readonly projectId: string }>,
): ReadonlyArray<T> =>
  projetos.filter(
    ({ environmentId, id }) =>
      dosAssistentes.includes(chave(environmentId, id)) &&
      chats.some((chat) => chat.environmentId === environmentId && chat.projectId === id),
  );

type Chat = JocaChatDoBotInput & {
  readonly environmentId: string;
  readonly projectId: string;
  readonly id: ThreadId;
  readonly createdAt: string;
};

/** A bot the person turned into a chat; a subagent becomes one as a copy, which carries no `bot`. */
const foiPassadoAChat = ({ bot, id, lineage }: Chat) =>
  bot != null
    ? bot.promotedAt !== null
    : lineage.parentThreadId !== null && id === idDaCopiaDoBot(lineage.parentThreadId);

/**
 * What the Chats tab lists. A bot is reached from the chat that launched it, so it is listed only when
 * that chat is not here. A routine's chats keep their own group, also in a bot or an assistant's
 * folder, until the person makes one a chat. An assistant's permanent chat stays with the assistant,
 * in `permanentes` for the search. Any other chat in its folder is listed, or nobody would find it.
 */
export function arrumarChats<T extends Chat>(
  todos: ReadonlyArray<T>,
  dosAssistentes: {
    readonly projetos: ReadonlyArray<string>;
    readonly permanentes: ReadonlyArray<string>;
    readonly sabidas: ReadonlyArray<string>;
    readonly botsSemPai: ReadonlySet<string>;
  },
  dasRotinas: ReadonlySet<string>,
): {
  readonly chats: ReadonlyArray<T>;
  readonly rotinas: ReadonlyArray<T>;
  readonly permanentes: ReadonlyArray<T>;
} {
  const chats: Array<T> = [];
  const rotinas: Array<T> = [];
  const permanentes: Array<T> = [];
  for (const chat of todos) {
    if (dosAssistentes.permanentes.includes(chave(chat.environmentId, chat.id))) {
      permanentes.push(chat);
    } else if (foiPassadoAChat(chat)) chats.push(chat);
    else if (dasRotinas.has(chave(chat.environmentId, chat.id))) rotinas.push(chat);
    else if (eChatDoBot(chat)) {
      if (dosAssistentes.botsSemPai.has(chave(chat.environmentId, chat.id))) chats.push(chat);
    } else {
      const pasta = chave(chat.environmentId, chat.projectId);
      if (!dosAssistentes.projetos.includes(pasta) || dosAssistentes.sabidas.includes(pasta)) {
        chats.push(chat);
      }
    }
  }
  return {
    chats: chats.length === todos.length ? todos : chats,
    rotinas: rotinas.sort(
      (a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id),
    ),
    permanentes,
  };
}

/** Hidden, the group still shows while one waits: the tab's dot points here. */
export const mostraGrupoDasRotinas = (
  grupo: "fechado" | "aberto" | "escondido",
  quantas: number,
  aEspera: number,
) => quantas > 0 && (grupo !== "escondido" || aEspera > 0);

/** Whether a chat with a row in the list waits for the person; a subagent has none. */
export const algumChatAEspera = <
  T extends VisibleThreadListThread & Parameters<typeof estadoDoChat>[0],
>(
  chats: ReadonlyArray<T>,
  delegatedUnderParent: ReadonlySet<string>,
): boolean =>
  filterVisibleThreadListThreads(chats, { delegatedUnderParent }).some(
    (chat) => estadoDoChat(chat) === "espera",
  );
