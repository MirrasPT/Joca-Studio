/** Recordings kept on this computer to send later, and what the person had already changed in them. */
import { JocaScreenPreparationPolicy } from "@t3tools/contracts";
import type { JocaDesktopRecoverableRecording } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { useSyncExternalStore } from "react";

import {
  readLocalStorageValue,
  removeLocalStorageItem,
  writeLocalStorageValue,
} from "~/hooks/useLocalStorage";
import { ponteDoEcra } from "./ponte";

const ReviewEdits = Schema.Struct({
  trimStartMs: Schema.Number,
  trimEndMs: Schema.NullOr(Schema.Number),
  policy: JocaScreenPreparationPolicy,
  /** Null while the person has not touched the text. */
  editedTranscript: Schema.NullOr(Schema.String),
});
export type ReviewEdits = typeof ReviewEdits.Type;

const StoredEdits = Schema.NullOr(ReviewEdits);
const editsKey = (sessionId: string) => `joca:screen-draft:${sessionId}`;

export function readReviewEdits(sessionId: string): ReviewEdits | null {
  return readLocalStorageValue(editsKey(sessionId), null, StoredEdits);
}

export function saveReviewEdits(sessionId: string, edits: ReviewEdits): void {
  writeLocalStorageValue(editsKey(sessionId), edits, null, StoredEdits);
}

type Draft = JocaDesktopRecoverableRecording;
let drafts: ReadonlyArray<Draft> = [];
const listeners = new Set<() => void>();
const publish = (next: ReadonlyArray<Draft>) => {
  drafts = next;
  for (const listener of listeners) listener();
};

export async function refreshScreenDrafts(): Promise<void> {
  const ponte = ponteDoEcra();
  if (ponte) publish(await ponte.recover().catch(() => drafts));
}

export async function discardScreenDraft(sessionId: string): Promise<void> {
  const ponte = ponteDoEcra();
  if (!ponte) return;
  await ponte.discardDraft(sessionId).catch(() => undefined);
  try {
    removeLocalStorageItem(editsKey(sessionId));
  } catch {
    // The recording is gone; a leftover note about it changes nothing.
  }
  await refreshScreenDrafts();
}

export function useScreenDrafts(): ReadonlyArray<Draft> {
  return useSyncExternalStore(
    (listener) => {
      if (listeners.size === 0) void refreshScreenDrafts();
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => drafts,
    () => drafts,
  );
}
