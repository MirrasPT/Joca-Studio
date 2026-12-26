import {
  eChatDoBot,
  type EnvironmentId,
  type JocaChatDoBotInput,
  type ServerConfig,
  type ThreadId,
} from "@t3tools/contracts";
import { idDaCopiaDoBot } from "@t3tools/shared/jocaBots";
import { Atom } from "effect/reactivity";

import type { JocaAssistantsList } from "./joca-assistentes.ts";
import { projetosDoJoca } from "./jocaCasa.ts";

const keyOf = (environmentId: string, id: string) => `${environmentId}:${id}`;

/** What belongs to the assistants, each as `<environmentId>:<id>`. */
export interface JocaAssistantPlaces {
  /** The projects that are an assistant's folder. */
  readonly projects: ReadonlySet<string>;
  /**
   * Those whose permanent chat is not known yet: its machine has not said, or it is being created.
   * Until then any chat in them may be the permanent one.
   */
  readonly unsettled: ReadonlySet<string>;
  /** Each assistant's permanent chat. */
  readonly permanentChats: ReadonlySet<string>;
}

const sameSet = (a: ReadonlySet<string>, b: ReadonlySet<string>) =>
  a.size === b.size && [...a].every((key) => b.has(key));

/**
 * The server names the assistants' projects with its configuration, before the lists arrive; the live
 * list adds the one just created, and an older server only says the folder.
 */
export function createJocaAssistantPlacesAtom(sources: {
  readonly configsAtom: Atom.Atom<
    ReadonlyMap<EnvironmentId, Pick<ServerConfig, "jocaWorkspaceRoot" | "jocaAssistantProjectIds">>
  >;
  readonly projectsAtom: Atom.Atom<
    ReadonlyArray<{
      readonly environmentId: EnvironmentId;
      readonly id: string;
      readonly workspaceRoot: string;
    }>
  >;
  readonly assistantsAtom: Atom.Atom<Pick<JocaAssistantsList, "homes" | "answered">>;
}): Atom.Atom<JocaAssistantPlaces> {
  return Atom.make((get): JocaAssistantPlaces => {
    const projects = new Set<string>();
    const permanentChats = new Set<string>();
    const configs: ReadonlyMap<
      string,
      Pick<ServerConfig, "jocaWorkspaceRoot" | "jocaAssistantProjectIds">
    > = get(sources.configsAtom);
    for (const [environmentId, config] of configs) {
      for (const id of config.jocaAssistantProjectIds ?? []) {
        projects.add(keyOf(environmentId, id));
      }
    }
    for (const project of projetosDoJoca(get(sources.projectsAtom), (id) => configs.get(id))) {
      projects.add(keyOf(project.environmentId, project.id));
    }
    const { homes, answered } = get(sources.assistantsAtom);
    const withoutChat = new Set<string>();
    for (const { environmentId, projectId, mainThreadId } of homes) {
      if (projectId !== null) projects.add(keyOf(environmentId, projectId));
      if (mainThreadId !== null) permanentChats.add(keyOf(environmentId, mainThreadId));
      else if (projectId !== null) withoutChat.add(keyOf(environmentId, projectId));
    }
    const unsettled = new Set(
      [...projects].filter(
        (key) => withoutChat.has(key) || !answered.some((id) => key.startsWith(`${id}:`)),
      ),
    );
    return { projects, unsettled, permanentChats };
  }).pipe(
    Atom.withEquality<JocaAssistantPlaces>(
      (a, b) =>
        sameSet(a.projects, b.projects) &&
        sameSet(a.unsettled, b.unsettled) &&
        sameSet(a.permanentChats, b.permanentChats),
    ),
    Atom.withLabel("joca:assistants:places"),
  );
}

/** An assistant's permanent chat, which only a search lists. */
export const isPermanentChat = (
  places: JocaAssistantPlaces,
  chat: { readonly environmentId: string; readonly id: string },
) => places.permanentChats.has(keyOf(chat.environmentId, chat.id));

// Deleting or archiving it loses the assistant's conversation, and moving it takes it from its
// assistant. `select` leads to the same actions in bulk.
const NOT_ON_A_PERMANENT_CHAT = new Set([
  "archive",
  "delete",
  "move-workspace",
  "continue-elsewhere",
  "select",
]);

/** A thread row's menu without what is not for an assistant's permanent chat. */
export function withoutPermanentChatActions<
  A extends { readonly id?: string | undefined; readonly subactions?: A[] | undefined },
>(actions: ReadonlyArray<A>): A[] {
  return actions
    .filter((action) => !NOT_ON_A_PERMANENT_CHAT.has(action.id ?? ""))
    .map((action) =>
      action.subactions
        ? { ...action, subactions: withoutPermanentChatActions(action.subactions) }
        : action,
    );
}

export function withoutAssistantProjects<
  T extends { readonly environmentId: string; readonly id: string },
>(projects: ReadonlyArray<T>, places: JocaAssistantPlaces): ReadonlyArray<T> {
  const rest = projects.filter(
    ({ environmentId, id }) => !places.projects.has(keyOf(environmentId, id)),
  );
  return rest.length === projects.length ? projects : rest;
}

type Chat = JocaChatDoBotInput & {
  readonly environmentId: string;
  readonly projectId: string;
  readonly id: ThreadId;
};

/** A bot the person turned into a chat; a subagent becomes one as a copy, which carries no `bot`. */
const becameChat = ({ bot, id, lineage }: Chat) =>
  bot != null
    ? bot.promotedAt !== null
    : lineage.parentThreadId !== null && id === idDaCopiaDoBot(lineage.parentThreadId);

/**
 * What Chats lists: everything but the assistants' permanent chats and the bots nobody turned into a
 * chat. Any other chat in an assistant's folder shows too, or nothing would lead to it. A routine's
 * chats stay, wherever they run, for their group; `routines` holds their keys. A search also lists the
 * permanent chats: what was said in them has to be found, and each assistant by its name.
 */
export function listedInChats<T extends Chat>(
  chats: ReadonlyArray<T>,
  places: JocaAssistantPlaces,
  routines: ReadonlySet<string>,
  searching = false,
): ReadonlyArray<T> {
  const listed = chats.filter((chat) => {
    const key = keyOf(chat.environmentId, chat.id);
    if (places.permanentChats.has(key)) return searching;
    if (routines.has(key)) return true;
    return (
      !eChatDoBot(chat) &&
      (becameChat(chat) || !places.unsettled.has(keyOf(chat.environmentId, chat.projectId)))
    );
  });
  return listed.length === chats.length ? chats : listed;
}
