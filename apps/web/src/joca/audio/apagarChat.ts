import {
  jocaAudiosLostLabel,
  jocaProjectAudiosLostLabel,
} from "@t3tools/client-runtime/state/joca-audio-labels";
import type { AtomCommandResult } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { ScopedThreadRef } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { getMessages, msg } from "gt-react";

import { readLocalApi } from "../../localApi";
import { readThreadShell } from "../../state/entities";
import { jocaAudioDoor } from "./porta";

/** True when deleting asks by itself, because audios would be lost with the chat. */
export const asksAboutAudios = ({ environmentId, threadId }: ScopedThreadRef) =>
  (jocaAudioDoor.current?.countFor(environmentId, threadId) ?? 0) > 0;

/** What a project takes along: the line for its question, and what to do once it is gone. */
export async function audiosOfProject(chats: ReadonlyArray<ScopedThreadRef>) {
  const door = jocaAudioDoor.current;
  const count = chats.reduce(
    (sum, { environmentId, threadId }) => sum + (door?.countFor(environmentId, threadId) ?? 0),
    0,
  );
  return {
    warning: count > 0 ? (await getMessages())(jocaProjectAudiosLostLabel(count)) : null,
    deleted: (gone: ReadonlyArray<Pick<EnvironmentThreadShell, "environmentId" | "id">>) => {
      for (const { environmentId, id } of gone) door?.chatDeleted(environmentId, id);
    },
  };
}

/** Chats whose audios the person was just told about, in another question. */
const told = new Map<string, { readonly count: number; readonly at: number }>();
/** Long enough for the deletion that follows the answer, and not for a later one. */
const TOLD_FOR_MS = 30_000;
const keyOf = ({ environmentId, threadId }: ScopedThreadRef) => `${environmentId}:${threadId}`;

/** The audios' line for a question that already has another reason, so it is the only one. */
export async function audiosInQuestion(chats: ReadonlyArray<ScopedThreadRef>) {
  const counts = chats.flatMap((chat) => {
    const count = jocaAudioDoor.current?.countFor(chat.environmentId, chat.threadId) ?? 0;
    return count > 0 ? [{ chat, count }] : [];
  });
  const total = counts.reduce((sum, { count }) => sum + count, 0);
  const label = chats.length === 1 ? jocaAudiosLostLabel : jocaProjectAudiosLostLabel;
  return {
    warning: total > 0 ? (await getMessages())(label(total)) : null,
    accepted: () => {
      for (const { chat, count } of counts) told.set(keyOf(chat), { count, at: Date.now() });
    },
  };
}

/** Deletes a chat and what was still on its way to it, once the person knows about the audios. */
export async function deleteWithAudios<A, E>(
  { environmentId, threadId }: ScopedThreadRef,
  deleteChat: () => Promise<AtomCommandResult<A, E>>,
): Promise<AtomCommandResult<A, E>> {
  const door = jocaAudioDoor.current;
  const count = door?.countFor(environmentId, threadId) ?? 0;
  const key = keyOf({ environmentId, threadId });
  const before = told.get(key);
  told.delete(key);
  const alreadyTold =
    before !== undefined && count <= before.count && Date.now() - before.at < TOLD_FOR_MS;
  if (count > 0 && !alreadyTold) {
    const m = await getMessages();
    const title = readThreadShell({ environmentId, threadId })?.title;
    const confirmed = await readLocalApi()?.dialogs.confirm(
      [
        title ? m(msg`Delete thread "${{ title }}"?`) : m(msg('Delete thread "this thread"?')),
        m(msg("This permanently clears conversation history for this thread.")),
        m(jocaAudiosLostLabel(count)),
      ].join("\n"),
      { variant: "destructive" },
    );
    if (!confirmed) return AsyncResult.failure(Cause.interrupt());
  }
  const result = await deleteChat();
  if (result._tag === "Success") door?.chatDeleted(environmentId, threadId);
  return result;
}
