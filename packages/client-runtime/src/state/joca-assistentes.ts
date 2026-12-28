import {
  type EnvironmentId,
  type JocaAssistant,
  type JocaAssistantImportStatus,
  type JocaAssistantPatch,
  JocaAssistantsError,
  type JocaAssistantsSnapshot,
  type JocaPermissionsSnapshot,
  WS_METHODS,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult, Atom } from "effect/reactivity";
import * as Schema from "effect/Schema";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import { createEnvironmentRpcSubscriptionAtomFamily } from "./runtime.ts";
import {
  hasUnseenCompletion,
  resolveThreadListRowStatus,
  type ThreadListRowStatusInput,
} from "./threadStatus.ts";

/** The assistants of each machine. Each app builds it once, beside its connection runtime. */
export const createJocaAssistantsAtoms = <R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) =>
  createEnvironmentRpcSubscriptionAtomFamily(runtime, {
    label: "environment-data:joca:assistants:live",
    tag: WS_METHODS.jocaAssistantsSubscribe,
  });

export interface JocaListedAssistant {
  readonly assistant: JocaAssistant;
  readonly environmentId: EnvironmentId;
  readonly machine: string;
  readonly connected: boolean;
  readonly suspended: boolean;
  /** Permission requests waiting for an answer, from its chats and its bots. */
  readonly openRequests: number;
  /** What came along when this assistant was the only one the app had. */
  readonly imported: JocaAssistantImportStatus | null;
}

export interface JocaMachine {
  readonly environmentId: EnvironmentId;
  readonly label: string;
}

/** An assistant's folder and permanent chat, also while it is being created or deleted. */
export interface JocaAssistantHome {
  readonly environmentId: EnvironmentId;
  readonly projectId: string | null;
  readonly mainThreadId: string | null;
}

export interface JocaAssistantsList {
  /** A connected machine has not answered yet. */
  readonly loading: boolean;
  /** No connected machine could say which assistants it has. */
  readonly failed: boolean;
  readonly severalMachines: boolean;
  /** The connected machines an assistant can be created on. */
  readonly machines: ReadonlyArray<JocaMachine>;
  readonly assistants: ReadonlyArray<JocaListedAssistant>;
  readonly homes: ReadonlyArray<JocaAssistantHome>;
  /** The machines whose assistants are known, off or not. */
  readonly answered: ReadonlyArray<EnvironmentId>;
  /** The machines that came out of a backup and are still holding everything stopped. */
  readonly restored: ReadonlyArray<EnvironmentId>;
}

/** The assistants of every machine, each keeping its last known state while its machine is off. */
export function createJocaAssistantsListAtom<E1, E2>(sources: {
  readonly identitiesAtom: Atom.Atom<ReadonlyArray<JocaMachine>>;
  readonly connectedIdsAtom: Atom.Atom<ReadonlyArray<EnvironmentId>>;
  readonly assistantsAtom: (
    environmentId: EnvironmentId,
  ) => Atom.Atom<AsyncResult.AsyncResult<JocaAssistantsSnapshot, E1>>;
  readonly permissionsAtom: (
    environmentId: EnvironmentId,
  ) => Atom.Atom<AsyncResult.AsyncResult<JocaPermissionsSnapshot, E2>>;
}): Atom.Atom<JocaAssistantsList> {
  return Atom.make((get): JocaAssistantsList => {
    const connectedIds = new Set(get(sources.connectedIdsAtom));
    const identities = get(sources.identitiesAtom);
    const machines: Array<JocaMachine> = [];
    const assistants: Array<JocaListedAssistant> = [];
    const homes: Array<JocaAssistantHome> = [];
    const answered: Array<EnvironmentId> = [];
    const restored: Array<EnvironmentId> = [];
    let loading = false;
    let failures = 0;
    for (const identity of identities) {
      const { environmentId, label } = identity;
      const connected = connectedIds.has(environmentId);
      const result = get(sources.assistantsAtom(environmentId));
      const snapshot = AsyncResult.getOrElse(result, () => null);
      if (snapshot === null) {
        if (connected && result._tag === "Failure") failures += 1;
        else if (connected) loading = true;
        continue;
      }
      answered.push(environmentId);
      if (snapshot.suspendedByRestore === true) restored.push(environmentId);
      if (connected) machines.push(identity);
      const requests =
        AsyncResult.getOrElse(get(sources.permissionsAtom(environmentId)), () => null)?.requests ??
        [];
      for (const assistant of snapshot.assistants) {
        const { projectId, mainThreadId } = assistant;
        homes.push({ environmentId, projectId, mainThreadId });
        if (assistant.state === "deleting") continue;
        assistants.push({
          assistant,
          environmentId,
          machine: label,
          connected,
          suspended: snapshot.suspendedAt !== null,
          openRequests: requests.filter(
            (request) => request.state === "open" && request.assistantId === assistant.id,
          ).length,
          imported: snapshot.import?.assistantId === assistant.id ? snapshot.import : null,
        });
      }
    }
    return {
      loading,
      failed: machines.length === 0 && failures > 0,
      severalMachines: identities.length > 1,
      machines,
      homes,
      answered,
      restored,
      assistants: assistants.sort(
        (a, b) =>
          a.assistant.name.localeCompare(b.assistant.name) ||
          a.machine.localeCompare(b.machine) ||
          a.assistant.id.localeCompare(b.assistant.id),
      ),
    };
  }).pipe(Atom.withLabel("joca:assistants:list"));
}

/** What stands in the list's place while it has no rows. */
export function jocaEmptyAssistantsList(
  list: Pick<JocaAssistantsList, "loading" | "failed" | "machines">,
): "loading" | "failed" | "disconnected" | "none" {
  if (list.loading) return "loading";
  if (list.failed) return "failed";
  // Only a connected machine can say there are none.
  return list.machines.length === 0 ? "disconnected" : "none";
}

/**
 * The machine a new assistant is being written for. It stays while that machine is off, and no
 * other takes its place: the choices and the request belong to it, and only the person changes it.
 */
export function jocaCreationMachine(
  chosen: JocaMachine | null,
  machines: ReadonlyArray<JocaMachine>,
): { readonly machine: JocaMachine | null; readonly connected: boolean } {
  if (chosen === null) return { machine: machines[0] ?? null, connected: machines.length > 0 };
  const now = machines.find(({ environmentId }) => environmentId === chosen.environmentId);
  return { machine: now ?? chosen, connected: now !== undefined };
}

export type JocaAssistantActivity =
  | "preparing"
  | "off"
  | "suspended"
  | "moved"
  | "waiting"
  | "working"
  | "unread"
  | "free";

function chatActivity(chat: ThreadListRowStatusInput): "waiting" | "working" | "unread" | null {
  switch (resolveThreadListRowStatus(chat)) {
    case "approval":
    case "input":
    case "action":
    case "request":
    case "failed":
    case "limited":
      return "waiting";
    case "preparing":
    case "working":
      return "working";
    case "waiting":
      return chat.runtime?.status === "running" ? "working" : null;
    case "ready":
      return hasUnseenCompletion(chat) ? "unread" : null;
    // The chat's machine does not answer: it neither works nor waits for me.
    case "connecting":
    case "reconnecting":
    case "offline":
      return null;
  }
}

/** The most urgent thing about an assistant, never stored: it comes from its chat and requests. */
export function jocaAssistantActivity(
  item: Pick<JocaListedAssistant, "connected" | "suspended" | "openRequests"> & {
    readonly assistant: Pick<JocaAssistant, "state" | "moved">;
  },
  chat: ThreadListRowStatusInput | null,
): JocaAssistantActivity {
  if (!item.connected) return "off";
  if (item.assistant.state === "creating") return "preparing";
  if (item.suspended) return "suspended";
  if (item.assistant.moved !== undefined) return "moved";
  if (item.openRequests > 0) return "waiting";
  return (chat === null ? null : chatActivity(chat)) ?? "free";
}

/** A field being edited: what was saved when the edit began, and what is written now. */
export interface JocaFieldEdit {
  readonly base: string;
  readonly text: string;
}

const isEdited = (edit: JocaFieldEdit | null, saved: string): edit is JocaFieldEdit =>
  edit !== null && edit.text !== saved;

export const writeJocaField = (
  previous: JocaFieldEdit | null,
  saved: string,
  text: string,
): JocaFieldEdit => ({ base: isEdited(previous, saved) ? previous.base : saved, text });

/** `conflict` when another device saved something else after this edit began. */
export const readJocaField = (edit: JocaFieldEdit | null, saved: string) => ({
  value: edit?.text ?? saved,
  edited: isEdited(edit, saved),
  conflict: isEdited(edit, saved) && edit.base !== saved,
});

const isAssistantsError = Schema.is(JocaAssistantsError);

/** Why the machine turned down a request about assistants, when it is the one that said so. */
export const jocaAssistantsRefusal = (cause: Cause.Cause<unknown> | undefined) => {
  const error = cause === undefined ? undefined : Cause.squash(cause);
  return isAssistantsError(error) ? error.reason : null;
};

/** A choice the machine turned down, and why. */
export interface JocaRefusedChoice {
  readonly patch: JocaAssistantPatch;
  readonly error: string;
}

/**
 * Saves each choice on its own, so one the machine refuses doesn't take the others with it. A
 * change made on another device ends it: what was left was chosen over what is no longer there.
 */
export async function saveJocaChoices(
  patch: JocaAssistantPatch,
  revision: number,
  save: (
    one: JocaAssistantPatch,
    baseRevision: number,
  ) => Promise<
    { readonly revision: number } | { readonly error: string; readonly conflict: boolean }
  >,
) {
  const saved: JocaAssistantPatch = {};
  let latest = revision;
  const refused: Array<JocaRefusedChoice> = [];
  for (const [field, value] of Object.entries(patch)) {
    const one = { [field]: value } as JocaAssistantPatch;
    const result = await save(one, latest);
    if ("revision" in result) {
      Object.assign(saved, one);
      latest = result.revision;
    } else if (result.conflict) {
      return { saved, revision: latest, refused: [], conflict: result.error };
    } else {
      refused.push({ patch: one, error: result.error });
    }
  }
  return { saved, revision: latest, refused, conflict: null };
}

/**
 * The assistant a chat answers to, whose computer it uses: its own chat, one in its folder, or a
 * bot it launched. Null for any other chat.
 */
export function jocaAssistantOfChat<
  T extends Pick<JocaListedAssistant, "assistant" | "environmentId">,
>(
  assistants: ReadonlyArray<T>,
  chat: {
    readonly environmentId: EnvironmentId;
    readonly threadId: string;
    readonly projectId: string | null;
    /** Who launched it, when it is a bot. */
    readonly launcher: { readonly environmentId: EnvironmentId; readonly threadId: string } | null;
  },
): T | null {
  const { environmentId, threadId, projectId, launcher } = chat;
  return (
    assistants.find(
      (item) =>
        item.environmentId === environmentId &&
        (item.assistant.mainThreadId === threadId ||
          (projectId !== null && item.assistant.projectId === projectId)),
    ) ??
    assistants.find(
      (item) =>
        item.environmentId === launcher?.environmentId &&
        item.assistant.mainThreadId === launcher.threadId,
    ) ??
    null
  );
}
