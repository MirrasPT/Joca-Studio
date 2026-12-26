import type { JocaVoiceResult, SpeechTranscriptionOptions } from "@t3tools/contracts";
import { encodeSpeechPcm16 } from "@t3tools/shared/speech";
import { ensureClientSettingsHydrated, getClientSettings } from "../../hooks/useSettings";
import { isOwned, own } from "../audio/posse";

export interface Entry {
  id: string;
  time: number;
  app: string;
  /** Empty until the recording is transcribed. */
  original: string;
  text: string;
  /** "blocked" until the words reach the person: those stay whatever the history settings say. */
  outcome: JocaVoiceResult;
  options: SpeechTranscriptionOptions;
  /** Size of the recording; zero once only the text is left. */
  bytes: number;
  /** The engine heard no words in it. */
  silent?: boolean;
  /** Still being recorded, so its audio is in pieces. */
  recording?: boolean;
  /** Made for a chat of this app, so the person decides what becomes of it. */
  forChat?: boolean;
  /** Dictated inside this app: with no words heard, only the person deletes it. */
  inApp?: boolean;
}
const listeners = new Set<() => void>();
export const subscribeHistory = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
const notify = () => {
  for (const listener of listeners) listener();
};
let database: Promise<IDBDatabase> | undefined;
function open() {
  return (database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open("joca:external-dictation", 2);
    req.onupgradeneeded = ({ oldVersion }) => {
      if (oldVersion < 1) {
        req.result.createObjectStore("history", { keyPath: "id" }).createIndex("time", "time");
        req.result.createObjectStore("audio");
      }
      req.result.createObjectStore("pieces");
    };
    req.onerror = () => {
      database = undefined;
      reject(req.error);
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = db.onclose = () => {
        db.close();
        database = undefined;
      };
      resolve(db);
    };
  }));
}
async function run<T>(
  mode: IDBTransactionMode,
  action: (
    history: IDBObjectStore,
    audio: IDBObjectStore,
    pieces: IDBObjectStore,
  ) => IDBRequest<T> | void,
) {
  const tx = (await open()).transaction(["history", "audio", "pieces"], mode);
  const request = action(
    tx.objectStore("history"),
    tx.objectStore("audio"),
    tx.objectStore("pieces"),
  );
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = tx.onerror = () => reject(tx.error);
  });
  return request?.result;
}
const piecesOf = (id: string) => IDBKeyRange.bound([id], [id, []]);

/** What this browser refused to store, held while the app is open. */
const unsaved = new Map<string, { entry: Entry; audio: Uint8Array }>();

/** The engine can miss a quiet voice, so what was said to this app is never dropped for it. */
const nobodySpoke = ({ silent, forChat, inApp }: Entry) => silent && !forChat && !inApp;
/** Undelivered words wait for the person; other silence follows the period like a delivered one. */
const waits = (entry: Entry) => entry.outcome === "blocked" && !nobodySpoke(entry);
/** Losing this recording would lose words: nothing else says them. */
export const onlyCopy = (entry: Entry) => !entry.text && !nobodySpoke(entry);

/** What keeping `days` deletes. Zero deletes the history, except what still waits for the person. */
const outOfPeriod = (entry: Entry, days: number) =>
  days
    ? !waits(entry) && entry.time <= Date.now() - days * 86_400_000
    : entry.outcome !== "blocked";

/** Over the limit, the oldest recordings go first and their text stays. Takes the oldest first. */
function overLimit(entries: ReadonlyArray<Entry>, limit: number): Entry[] {
  let total = entries.reduce((sum, { bytes }) => sum + (bytes || 0), 0);
  return entries.filter((entry) => {
    if (total <= limit || !entry.bytes || onlyCopy(entry)) return false;
    total -= entry.bytes;
    return true;
  });
}

function trim(records: IDBObjectStore, sounds: IDBObjectStore, limit: number) {
  const all = records.index("time").getAll() as IDBRequest<Entry[]>;
  all.onsuccess = () => {
    for (const entry of overLimit(all.result, limit)) {
      sounds.delete(entry.id);
      records.put({ ...entry, bytes: 0 });
    }
  };
}
const MB = 1024 * 1024;
/** Until the person's own limit is known nothing is deleted: theirs may be larger. */
const limitBytes = () =>
  ensureClientSettingsHydrated().then(
    () => getClientSettings().jocaVoiceHistoryLimitMb * MB,
    () => Infinity,
  );

/** What a new period or limit would delete, counted before it is saved. */
export async function countLost(change: {
  readonly days?: number;
  readonly limitMb?: number;
}): Promise<{ readonly dictations: number; readonly recordings: number }> {
  const oldestFirst = (await readHistory()).reverse();
  const { days, limitMb } = change;
  return {
    dictations:
      days === undefined ? 0 : oldestFirst.filter((entry) => outOfPeriod(entry, days)).length,
    recordings: limitMb === undefined ? 0 : overLimit(oldestFirst, limitMb * MB).length,
  };
}

/** False when it is only in memory, so whoever else holds the words must keep them. */
export async function saveHistory(entry: Entry, audio: Uint8Array) {
  const limit = await limitBytes();
  const stored = await run("readwrite", (records, sounds, pieces) => {
    records.put(entry);
    if (audio.length) sounds.put(audio, entry.id);
    pieces.delete(piecesOf(entry.id));
    trim(records, sounds, limit);
  }).then(
    () => true,
    () => false,
  );
  if (stored) unsaved.delete(entry.id);
  else unsaved.set(entry.id, { entry, audio });
  notify();
  return stored;
}
/** Tries again to store what is only in memory. True once closing the app would not lose it. */
export async function isStored(id: string) {
  const memory = unsaved.get(id);
  return !memory || saveHistory(memory.entry, memory.audio);
}
/** Leaves a deleted entry deleted. With the history off, words that arrived are not kept. */
export async function changeEntry(id: string, change: Partial<Entry>) {
  await ensureClientSettingsHydrated().catch(() => undefined);
  const settled = (entry: Entry) =>
    !getClientSettings().jocaVoiceHistoryDays && entry.outcome !== "blocked";
  const memory = unsaved.get(id);
  if (memory) {
    memory.entry = { ...memory.entry, ...change };
    if (settled(memory.entry)) unsaved.delete(id);
    // Its pieces would come back as a dictation nobody received.
    if (!waits(memory.entry))
      await run("readwrite", (records, _, pieces) => {
        records.delete(id);
        pieces.delete(piecesOf(id));
      }).catch(() => undefined);
  } else
    await run("readwrite", (records, sounds) => {
      const found = records.get(id) as IDBRequest<Entry | undefined>;
      found.onsuccess = () => {
        if (!found.result) return;
        const next = { ...found.result, ...change };
        if (settled(next)) {
          records.delete(id);
          sounds.delete(id);
        } else records.put(next);
      };
    });
  notify();
}
export async function removeEntry(id: string) {
  unsaved.delete(id);
  await run("readwrite", (records, sounds, pieces) => {
    records.delete(id);
    sounds.delete(id);
    pieces.delete(piecesOf(id));
  });
  notify();
}
export async function pruneHistory() {
  const limit = await limitBytes();
  if (limit === Infinity) return;
  const days = getClientSettings().jocaVoiceHistoryDays;
  await run("readwrite", (records, sounds) => {
    const request = records
      .index("time")
      .openCursor(days ? IDBKeyRange.upperBound(Date.now() - days * 86_400_000) : undefined);
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return trim(records, sounds, limit);
      const entry: Entry = cursor.value;
      if (outOfPeriod(entry, days)) {
        sounds.delete(entry.id);
        cursor.delete();
      }
      cursor.continue();
    };
  });
  notify();
}
/** Everything the list shows. A recording still being made is not in it. */
export async function removeAll() {
  const all = await readHistory();
  unsaved.clear();
  await run("readwrite", (records, sounds, pieces) => {
    for (const { id } of all) {
      records.delete(id);
      sounds.delete(id);
      // One that was only in memory may still have its pieces on disk.
      pieces.delete(piecesOf(id));
    }
  });
  notify();
}
/** Frees the space and keeps every text, and the recordings that have none. */
export async function removeSounds() {
  await run("readwrite", (records, sounds) => trim(records, sounds, 0));
  notify();
}
export async function readHistory(): Promise<Entry[]> {
  const stored = await run<Entry[]>("readonly", (records) => records.index("time").getAll()).catch(
    (error: unknown) => {
      if (!unsaved.size) throw error;
      return [];
    },
  );
  return [...(stored ?? []), ...[...unsaved.values()].map(({ entry }) => entry)]
    .filter(({ recording }) => !recording)
    .sort((a, b) => b.time - a.time);
}
export async function readEntry(id: string): Promise<Entry | undefined> {
  return unsaved.get(id)?.entry ?? run<Entry>("readonly", (records) => records.get(id));
}
export async function readSound(id: string) {
  return unsaved.get(id)?.audio ?? run<Uint8Array>("readonly", (_, audio) => audio.get(id));
}

/** Recordings this page is making; any other in pieces was cut short with its page. */
const underway = new Set<string>();
const lockOf = (id: string) => `joca-recording:${id}`;
const PIECE_SAMPLES = 16_000;

/** Saves a recording second by second, so a page that reloads or crashes does not take it along. */
export function keepPieces(id: string, chat?: { readonly name: string }) {
  underway.add(id);
  const release = own(lockOf(id));
  let waiting: Float32Array[] = [];
  let samples = 0;
  let count = 0;
  let listed = false;
  let time: number | undefined;
  return {
    add(pcm: Float32Array, options: SpeechTranscriptionOptions) {
      if (!underway.has(id)) return;
      waiting.push(pcm);
      samples += pcm.length;
      if (samples < PIECE_SAMPLES) return;
      const whole = new Float32Array(samples);
      let at = 0;
      for (const part of waiting) {
        whole.set(part, at);
        at += part.length;
      }
      waiting = [];
      samples = 0;
      const piece = count++;
      time ??= Date.now();
      void run("readwrite", (records, _, pieces) => {
        // Until one write works: pieces without their entry are never found again.
        if (!listed)
          records.put({
            id,
            time: time!,
            app: chat?.name ?? "",
            original: "",
            text: "",
            outcome: "blocked",
            options,
            bytes: 0,
            recording: true,
            ...(chat ? { forChat: true } : {}),
          } satisfies Entry);
        pieces.put(encodeSpeechPcm16(whole), [id, piece]);
      }).then(
        () => (listed = true),
        () => undefined,
      );
    },
    /** From here on the pieces are history's: replaced by the whole, removed, or joined. */
    end: () => {
      underway.delete(id);
      release();
    },
  };
}
/** Joins what each recording cut short had saved, of the app's chats or of other programs. */
export async function joinPieces(forChat: boolean): Promise<Entry[]> {
  const entries = await run<Entry[]>("readonly", (records) => records.getAll());
  const joined: Entry[] = [];
  for (const { recording, ...entry } of entries ?? []) {
    if (!recording || Boolean(entry.forChat) !== forChat) continue;
    if (underway.has(entry.id) || (await isOwned(lockOf(entry.id)))) continue;
    // Memory has the whole of it, and maybe its words.
    if (unsaved.has(entry.id)) continue;
    const pieces =
      (await run<Uint8Array[]>("readonly", (_, __, store) => store.getAll(piecesOf(entry.id)))) ??
      [];
    const audio = new Uint8Array(pieces.reduce((sum, { length }) => sum + length, 0));
    let at = 0;
    for (const piece of pieces) {
      audio.set(piece, at);
      at += piece.length;
    }
    const whole = { ...entry, bytes: audio.length };
    if (!audio.length) await removeEntry(entry.id);
    else if (await saveHistory(whole, audio)) joined.push(whole);
  }
  return joined;
}
