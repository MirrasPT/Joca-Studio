import { createJocaScreenCommands } from "@t3tools/client-runtime/state/joca-ecra";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, JocaScreenRecord, MessageId, ThreadId } from "@t3tools/contracts";
import { useSyncExternalStore } from "react";

import { connectionAtomRuntime } from "~/connection/runtime";
import { appAtomRegistry } from "~/rpc/atomRegistry";

export const screenCommands = createJocaScreenCommands(connectionAtomRuntime);

let recordingActive = false;
const activeListeners = new Set<() => void>();

/** Masks vault secrets and password inputs in the web UI while a screen recording is active. */
export function setJocaScreenRecordingActive(active: boolean): void {
  if (recordingActive === active) return;
  recordingActive = active;
  if (typeof document !== "undefined") {
    if (active) document.documentElement.dataset.jocaScreenRecording = "true";
    else delete document.documentElement.dataset.jocaScreenRecording;
  }
  for (const listener of activeListeners) listener();
}

function isJocaScreenRecordingActive(): boolean {
  return recordingActive;
}

export function useIsJocaScreenRecordingActive(): boolean {
  return useSyncExternalStore(
    (cb) => {
      activeListeners.add(cb);
      return () => activeListeners.delete(cb);
    },
    isJocaScreenRecordingActive,
    () => false,
  );
}

interface ThreadCacheEntry {
  readonly byMessageId: ReadonlyMap<MessageId, JocaScreenRecord>;
  readonly loadedAt: number;
}

function cacheKey(environmentId: EnvironmentId, threadId: ThreadId): string {
  return `${environmentId}::${threadId}`;
}

/** Per-chat cache, so every message of a chat shares one request. `load` gives null on failure. */
export function createScreenRecordingCache(
  load: (
    environmentId: EnvironmentId,
    threadId: ThreadId,
  ) => Promise<ReadonlyArray<JocaScreenRecord> | null>,
) {
  const threads = new Map<string, ThreadCacheEntry>();
  const inFlight = new Set<string>();
  const listeners = new Set<() => void>();
  const store = (key: string, records: ReadonlyArray<JocaScreenRecord>, loadedAt: number) => {
    const byMessageId = new Map(threads.get(key)?.byMessageId ?? []);
    for (const record of records) if (record.messageId) byMessageId.set(record.messageId, record);
    threads.set(key, { byMessageId, loadedAt });
    for (const listener of listeners) listener();
  };

  return {
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    get(environmentId: EnvironmentId, threadId: ThreadId, messageId: MessageId) {
      return threads.get(cacheKey(environmentId, threadId))?.byMessageId.get(messageId) ?? null;
    },
    registerSent(environmentId: EnvironmentId, threadId: ThreadId, record: JocaScreenRecord): void {
      const key = cacheKey(environmentId, threadId);
      // Knowing one recording is not having loaded the chat: its older ones still have to be fetched.
      store(key, [record], threads.get(key)?.loadedAt ?? 0);
    },
    async ensureLoaded(environmentId: EnvironmentId, threadId: ThreadId): Promise<void> {
      const key = cacheKey(environmentId, threadId);
      if (Date.now() - (threads.get(key)?.loadedAt ?? 0) < 30_000 || inFlight.has(key)) return;
      inFlight.add(key);
      try {
        const records = await load(environmentId, threadId);
        if (records) store(key, records, Date.now());
      } finally {
        inFlight.delete(key);
      }
    },
  };
}

const recordings = createScreenRecordingCache(async (environmentId, threadId) => {
  const result = await runAtomCommand(
    appAtomRegistry,
    screenCommands.list,
    { environmentId, input: { threadId } },
    { reportFailure: false },
  );
  return result._tag === "Success" ? result.value.recordings : null;
});

export const registerSentScreenRecording = recordings.registerSent;

export function useMessageScreenRecording(
  environmentId: EnvironmentId,
  threadId: ThreadId,
  messageId: MessageId,
): JocaScreenRecord | null {
  return useSyncExternalStore(
    (cb) => {
      void recordings.ensureLoaded(environmentId, threadId);
      return recordings.subscribe(cb);
    },
    () => recordings.get(environmentId, threadId, messageId),
    () => null,
  );
}

/** The video the recording card already plays, so the message does not show it twice. */
export function useScreenCardVideoId(
  thread: { readonly environmentId: EnvironmentId; readonly threadId: ThreadId } | null,
  messageId: MessageId,
): string | null {
  return useSyncExternalStore(
    recordings.subscribe,
    () =>
      thread
        ? (recordings.get(thread.environmentId, thread.threadId, messageId)?.message?.gravacao
            .videoAttachmentId ?? null)
        : null,
    () => null,
  );
}
