/** Recordings kept in this browser until their text is in the chat. */
import type { JocaAudioStorage } from "@t3tools/client-runtime/state/joca-audio";

const DATABASE = "joca:audio-queue";
const ENTRIES = "entries";
const AUDIO = "audio";

let database: Promise<IDBDatabase> | undefined;

function open() {
  return (database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.addEventListener("upgradeneeded", () => {
      request.result.createObjectStore(ENTRIES);
      request.result.createObjectStore(AUDIO);
    });
    request.addEventListener("success", () => {
      const db = request.result;
      const forget = () => {
        database = undefined;
        db.close();
      };
      db.addEventListener("close", forget);
      db.addEventListener("versionchange", forget);
      resolve(db);
    });
    request.addEventListener("error", () => {
      database = undefined;
      reject(request.error);
    });
  }));
}

async function run<A>(
  mode: IDBTransactionMode,
  use: (entries: IDBObjectStore, audio: IDBObjectStore) => IDBRequest<A> | void,
): Promise<A | undefined> {
  const transaction = (await open()).transaction([ENTRIES, AUDIO], mode, { durability: "strict" });
  const request = use(transaction.objectStore(ENTRIES), transaction.objectStore(AUDIO));
  await new Promise<void>((resolve, reject) => {
    transaction.addEventListener("complete", () => resolve());
    transaction.addEventListener("abort", () => reject(transaction.error));
    transaction.addEventListener("error", () => reject(transaction.error));
  });
  return request?.result;
}

/** Held until the page closes or the audio is done, so two windows never look after the same one. */
const held = new Map<string, () => void>();

export async function ownJocaAudio(jobId: string): Promise<boolean> {
  if (held.has(jobId) || !navigator.locks) return true;
  return new Promise<boolean>((resolve) => {
    void navigator.locks
      .request(`joca-audio:${jobId}`, { ifAvailable: true }, (lock) => {
        if (!lock) {
          resolve(false);
          return;
        }
        return new Promise<void>((release) => {
          held.set(jobId, release);
          resolve(true);
        });
      })
      .catch(() => resolve(false));
  });
}

export const jocaAudioStorage: JocaAudioStorage = {
  load: async () => (await run<string[]>("readonly", (entries) => entries.getAll())) ?? [],
  save: async (jobId, entry, bytes) => {
    await run("readwrite", (entries, audio) => {
      entries.put(entry, jobId);
      if (bytes) audio.put(bytes, jobId);
    });
  },
  readAudio: async (jobId) =>
    (await run<Uint8Array | undefined>("readonly", (_, audio) => audio.get(jobId))) ?? null,
  remove: async (jobId) => {
    await run("readwrite", (entries, audio) => {
      entries.delete(jobId);
      audio.delete(jobId);
    });
    held.get(jobId)?.();
    held.delete(jobId);
  },
};
