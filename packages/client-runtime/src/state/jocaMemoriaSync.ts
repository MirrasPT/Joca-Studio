/**
 * Keeps the memories the same on every machine of the person. The app joins the copies fact by fact
 * and carries the result, and keeps the last one it saw so two machines that are never on together
 * still meet through it.
 */
import type {
  EnvironmentId,
  JocaMemorySyncCopy,
  JocaMemorySyncReadInput,
  JocaMemorySyncReadResult,
} from "@t3tools/contracts";
import { joinMemories, memoryStateId } from "@t3tools/shared/jocaMemoria";

export type MemoryCopies = Readonly<Record<string, JocaMemorySyncCopy>>;

export interface MemorySyncHost {
  readonly machines: () => ReadonlyArray<EnvironmentId>;
  /** `null` when the machine did not answer or is too old to know about this. */
  readonly read: (
    environmentId: EnvironmentId,
    input: JocaMemorySyncReadInput,
  ) => Promise<JocaMemorySyncReadResult | null>;
  /** The keys that machine refused, or `null` when the copies did not arrive. */
  readonly write: (
    environmentId: EnvironmentId,
    copies: ReadonlyArray<JocaMemorySyncCopy>,
  ) => Promise<ReadonlyArray<string> | null>;
  readonly load: () => MemoryCopies;
  readonly save: (copies: MemoryCopies) => Promise<void>;
  readonly later: (run: () => void, ms: number) => void;
  readonly onError: (error: unknown) => void;
}

/** The most one write takes. */
const BATCH = 50;
const COPIES_KEPT = 100;
/** After these, the app's own regular look goes on trying. */
const RETRY_AFTER_MS = [15_000, 30_000, 60_000, 120_000, 240_000];

// An assistant's notes stay on its machines: deleting it must leave none here.
const travelsWithTheApp = (key: string) => !key.startsWith("assistant:");

const lastChange = ({ facts }: JocaMemorySyncCopy) =>
  facts.reduce((last, { at }) => (at > last ? at : last), "");

export function createMemorySync(host: MemorySyncHost): { readonly run: () => Promise<void> } {
  // What a machine answered to, taken or turned down, is not sent again until it connects anew.
  const settled = new Map<EnvironmentId, Set<string>>();
  // What each machine held when a memory was last joined: the same again needs no reading. Two
  // machines may never end equal, when one of them cannot hold a fact.
  const lastJoined = new Map<string, string>();

  /** `false` when a machine that is on did not answer to what it was sent. */
  const pass = async (): Promise<boolean> => {
    const connected = host.machines();
    for (const environmentId of settled.keys()) {
      if (connected.includes(environmentId)) continue;
      settled.delete(environmentId);
      lastJoined.clear();
    }
    const machines = (
      await Promise.all(
        connected.map(async (environmentId) => {
          const result = await host.read(environmentId, {});
          return result === null
            ? null
            : { environmentId, heads: new Map(result.heads.map(({ key, id }) => [key, id])) };
        }),
      )
    ).filter((machine) => machine !== null);

    const kept = host.load();
    const wanted = new Map<string, string>();
    for (const key of new Set(machines.flatMap(({ heads }) => [...heads.keys()]))) {
      const ids = new Set(machines.flatMap(({ heads }) => heads.get(key) ?? []));
      const mine = kept[key];
      if (travelsWithTheApp(key)) ids.add(mine === undefined ? "" : memoryStateId(mine));
      const held = JSON.stringify([
        machines.map(({ environmentId, heads }) => [environmentId, heads.get(key) ?? null]).sort(),
        mine === undefined ? "" : memoryStateId(mine),
      ]);
      if (ids.size > 1 && lastJoined.get(key) !== held) wanted.set(key, held);
    }
    if (wanted.size === 0) return true;

    let answered = true;
    const joined = new Map<string, JocaMemorySyncCopy>();
    const hold = (copy: JocaMemorySyncCopy) => {
      const held = joined.get(copy.key);
      joined.set(
        copy.key,
        held === undefined ? copy : { key: copy.key, ...joinMemories(held, copy) },
      );
    };
    for (const key of wanted.keys()) {
      if (travelsWithTheApp(key) && kept[key] !== undefined) hold(kept[key]);
    }
    for (const { environmentId, heads } of machines) {
      const keys = [...wanted.keys()].filter((key) => (heads.get(key) ?? "") !== "");
      if (keys.length === 0) continue;
      const result = await host.read(environmentId, { keys });
      if (result === null) answered = false;
      else result.copies.forEach(hold);
    }

    const next = Object.entries({
      ...kept,
      ...Object.fromEntries([...joined].filter(([key]) => travelsWithTheApp(key))),
    }).sort(([, a], [, b]) => (lastChange(a) < lastChange(b) ? 1 : -1));
    // Without room to keep them, the machines that are on still get theirs.
    await host.save(Object.fromEntries(next.slice(0, COPIES_KEPT))).catch(host.onError);

    for (const { environmentId, heads } of machines) {
      const given = settled.get(environmentId) ?? new Set<string>();
      settled.set(environmentId, given);
      const nameOf = (copy: JocaMemorySyncCopy) => `${copy.key}|${memoryStateId(copy)}`;
      const missing = [...joined.values()].filter(
        (copy) =>
          heads.has(copy.key) &&
          heads.get(copy.key) !== memoryStateId(copy) &&
          !given.has(nameOf(copy)),
      );
      for (let from = 0; from < missing.length; from += BATCH) {
        const batch = missing.slice(from, from + BATCH);
        if ((await host.write(environmentId, batch)) === null) answered = false;
        else for (const copy of batch) given.add(nameOf(copy));
      }
    }
    if (answered) for (const [key, held] of wanted) lastJoined.set(key, held);
    return answered;
  };

  let running: Promise<void> | null = null;
  let again = false;
  let failures = 0;
  const loop = async () => {
    let answered = true;
    do {
      again = false;
      answered = await pass();
    } while (again);
    if (answered) {
      failures = 0;
      return;
    }
    const wait = RETRY_AFTER_MS[failures];
    failures += 1;
    if (wait !== undefined) host.later(() => void run(), wait);
  };
  const run = (): Promise<void> => {
    if (running !== null) {
      again = true;
      return running;
    }
    running = loop()
      .catch(host.onError)
      .finally(() => {
        running = null;
      });
    return running;
  };
  return { run };
}
