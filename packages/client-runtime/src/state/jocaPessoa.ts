/**
 * Carries the person's choices between their machines. Each machine keeps its own copy and this app
 * keeps one more, so a change made with nothing connected waits here and leaves on the next contact.
 */
import {
  type EnvironmentId,
  type JocaPersonEntries,
  type JocaPersonEntry,
  type JocaPersonKey,
  type JocaPersonSettings,
  jocaPersonSetting,
  jocaPersonSettings,
  jocaPersonValue,
  jocaPersonValueText,
} from "@t3tools/contracts";
import {
  isJocaPersonList,
  jocaPersonEntriesClash,
  jocaPersonValueFits,
  jocaPersonValueStaysHere,
  type JocaLostVariant,
  joinJocaPersonEntries,
  joinJocaPersonEntry,
  lostJocaPersonVariants,
  missingJocaPersonEntries,
  nextJocaPersonEntry,
  readJocaPersonEntries,
} from "@t3tools/shared/jocaPessoa";
import * as DateTime from "effect/DateTime";

export type PersonConflict =
  | { readonly key: string; readonly kept: unknown; readonly lost: unknown }
  /** Two lists were joined and these spellings could not stay where they were. */
  | { readonly key: string; readonly variants: ReadonlyArray<JocaLostVariant> };

export interface PersonSyncPlan {
  readonly entries: JocaPersonEntries;
  /** Choices made elsewhere that this device's own settings still have to take. */
  readonly adopt: Readonly<Record<string, unknown>>;
  readonly pushes: ReadonlyMap<EnvironmentId, JocaPersonEntries>;
  /** Choices made in two places, or found different when two machines first met. */
  readonly conflicts: ReadonlyArray<PersonConflict>;
  /** Choices that cannot be sent. They stay on this device and hold nothing else back. */
  readonly unsendable: ReadonlyArray<string>;
}

const sameValue = (a: unknown, b: unknown) => jocaPersonValueText(a) === jocaPersonValueText(b);

function findConflicts(
  entries: JocaPersonEntries,
  copies: ReadonlyArray<JocaPersonEntries>,
): Array<PersonConflict> {
  return Object.entries(entries).flatMap(([key, winner]) => {
    const found = copies.flatMap((copy) => copy[key] ?? []);
    // The copy that won, as its own machine had it: the joined one already knows all the others.
    const own = found.find(
      ({ value, revision, updatedAt }) =>
        value === winner.value && revision === winner.revision && updatedAt === winner.updatedAt,
    );
    const other = own && found.find((entry) => jocaPersonEntriesClash(key, own, entry));
    return own === undefined || other === undefined
      ? []
      : [
          {
            key,
            kept: jocaPersonValue({ [key]: own }, key),
            lost: jocaPersonValue({ [key]: other }, key),
          },
        ];
  });
}

export function planPersonSync(input: {
  /** What this app knew the last time it looked. */
  readonly known: JocaPersonEntries;
  /** The device's settings that follow the person, as they are now. */
  readonly local: Readonly<Record<string, unknown>>;
  readonly machines: ReadonlyMap<EnvironmentId, JocaPersonEntries>;
  readonly now: string;
}): PersonSyncPlan {
  const machines = [...input.machines.values()];
  const mine: Record<string, JocaPersonEntry> = { ...input.known };
  const conflicts: Array<PersonConflict> = [];
  const unsendable: Array<string> = [];
  const here = new Set<string>();
  for (const [key, value] of Object.entries(input.local)) {
    if (!jocaPersonValueFits(key, value)) {
      here.add(key);
      if (!jocaPersonValueStaysHere(key, value)) unsendable.push(key);
      continue;
    }
    if (sameValue(value, jocaPersonValue(input.known, key))) continue;
    const known = input.known[key];
    const theirs = joinJocaPersonEntries(machines)[key];
    // Another window already took it from there: the same choice, not a new one.
    if (
      theirs !== undefined &&
      sameValue(value, jocaPersonValue({ [key]: joinJocaPersonEntry(key, known, theirs) }, key))
    ) {
      continue;
    }
    // A device that never saw this choice joins the others: theirs stands. Lists keep both.
    if (known !== undefined || theirs === undefined || isJocaPersonList(key)) {
      mine[key] = nextJocaPersonEntry(key, known, value, input.now);
    } else {
      const kept = jocaPersonValue({ [key]: theirs }, key);
      if (!sameValue(kept, value)) conflicts.push({ key, kept, lost: value });
    }
  }
  const copies = [mine, ...machines];
  const entries = joinJocaPersonEntries(copies);
  let seen = mine;
  for (const copy of machines) {
    for (const [key, entry] of Object.entries(copy)) {
      const variants = lostJocaPersonVariants(key, seen[key], entry);
      if (variants.length > 0) conflicts.push({ key, variants });
    }
    seen = joinJocaPersonEntries([seen, copy]);
  }
  const adopt = Object.fromEntries(
    Object.entries(input.local).flatMap(([key, value]) => {
      const kept = jocaPersonValue(entries, key);
      return here.has(key) || sameValue(kept, value) ? [] : [[key, kept] as const];
    }),
  );
  const pushes = new Map<EnvironmentId, JocaPersonEntries>();
  for (const [environmentId, held] of input.machines) {
    const missing = missingJocaPersonEntries(entries, held);
    if (Object.keys(missing).length > 0) pushes.set(environmentId, missing);
  }
  const alone = new Set(conflicts.map(({ key }) => key));
  return {
    entries,
    adopt,
    pushes,
    conflicts: [
      ...conflicts,
      ...findConflicts(entries, copies).filter(({ key }) => !here.has(key) && !alone.has(key)),
    ],
    unsendable,
  };
}

/**
 * What came of sending choices to a machine. `failed` is tried again; `outdated` is a version from
 * before choices followed the person, and `denied` a machine this app may only read.
 */
export type PersonPushResult =
  | { readonly entries: JocaPersonEntries; readonly refused: ReadonlyArray<string> }
  | "failed"
  | "outdated"
  | "denied";

export interface PersonPending {
  readonly environmentId: EnvironmentId;
  /** `partial`: the machine took the rest and does not know these. */
  readonly reason: "retrying" | "outdated" | "denied" | "partial";
  readonly keys: ReadonlyArray<string>;
}

export interface PersonSyncStatus {
  readonly pending: ReadonlyArray<PersonPending>;
  readonly unsendable: ReadonlyArray<string>;
}

/** What each app gives the sync: where its copy lives and how it reaches settings and machines. */
export interface PersonSyncHost {
  /**
   * A second window of the same app shares the copy and the settings of the main one. It shows and
   * keeps what the person chooses there, and leaves comparing and sending to the main window: two
   * comparing at different moments would each take the other's choice for a new one.
   */
  readonly follows?: boolean;
  /**
   * The settings as saved now, with what other windows changed. `null` until they are loaded:
   * defaults must never look like a choice.
   */
  readonly local: () => Promise<Readonly<Record<string, unknown>> | null>;
  /** With `seen`, a setting that is no longer what was compared stays: the person just changed it. */
  readonly adopt: (
    values: Readonly<Record<string, unknown>>,
    seen?: Readonly<Record<string, unknown>>,
  ) => Promise<void>;
  readonly machines: () => ReadonlyMap<EnvironmentId, JocaPersonEntries>;
  readonly push: (
    environmentId: EnvironmentId,
    entries: JocaPersonEntries,
  ) => Promise<PersonPushResult>;
  readonly load: () => JocaPersonEntries;
  readonly save: (entries: JocaPersonEntries) => Promise<void>;
  readonly onConflicts: (conflicts: ReadonlyArray<PersonConflict>) => void;
  readonly onError: (error: unknown) => void;
  /** Runs `work` once after `ms`; gives back how to call it off. */
  readonly after: (ms: number, work: () => void) => () => void;
}

export interface PersonSync {
  readonly run: () => Promise<void>;
  readonly change: (values: Partial<Record<JocaPersonKey, unknown>>) => Promise<void>;
  readonly settings: () => JocaPersonSettings;
  readonly status: () => PersonSyncStatus;
  readonly subscribe: (listener: () => void) => () => void;
}

const FIRST_WAIT = 2_000;
const LONGEST_WAIT = 5 * 60_000;

interface MachineState {
  failures: number;
  callOff: (() => void) | null;
  closed: "outdated" | "denied" | null;
  /** What the machine does not know, by the version that was sent. */
  readonly refused: Map<string, string>;
}

export function createPersonSync(host: PersonSyncHost): PersonSync {
  const listeners = new Set<() => void>();
  const states = new Map<EnvironmentId, MachineState>();
  // Only choices this version carries: a copy from before may hold one that must not travel.
  const load = () => readJocaPersonEntries(host.load());
  const machinesNow = () =>
    new Map([...host.machines()].map(([id, held]) => [id, readJocaPersonEntries(held)] as const));
  const stamp = (entry: JocaPersonEntry) => `${entry.revision}@${entry.updatedAt}`;
  let settings = jocaPersonSettings(load());
  let status: PersonSyncStatus = { pending: [], unsendable: [] };
  let queue: Promise<void> = Promise.resolve();
  let waiting = false;

  const publish = (entries: JocaPersonEntries, nextStatus = status) => {
    const next = jocaPersonSettings(entries);
    if (sameValue(next, settings) && sameValue(nextStatus, status)) return;
    settings = next;
    status = nextStatus;
    for (const listener of listeners) listener();
  };

  const stateOf = (environmentId: EnvironmentId) => {
    const state: MachineState = states.get(environmentId) ?? {
      failures: 0,
      callOff: null,
      closed: null,
      refused: new Map(),
    };
    states.set(environmentId, state);
    return state;
  };

  const send = async (
    environmentId: EnvironmentId,
    entries: JocaPersonEntries,
  ): Promise<PersonPending | null> => {
    const state = stateOf(environmentId);
    const keys = Object.keys(entries);
    if (state.closed !== null) return { environmentId, reason: state.closed, keys };
    if (state.callOff !== null) return { environmentId, reason: "retrying", keys };
    const fresh = Object.fromEntries(
      Object.entries(entries).filter(([key, entry]) => state.refused.get(key) !== stamp(entry)),
    );
    if (Object.keys(fresh).length > 0) {
      const result = await host.push(environmentId, fresh).catch(() => "failed" as const);
      if (result === "outdated" || result === "denied") {
        state.closed = result;
        return { environmentId, reason: result, keys };
      }
      const unknown = result === "failed" ? [] : result.refused;
      const lost =
        result === "failed" ||
        Object.keys(missingJocaPersonEntries(fresh, result.entries)).some(
          (key) => !unknown.includes(key),
        );
      if (lost) {
        const wait = Math.min(FIRST_WAIT * 2 ** state.failures, LONGEST_WAIT);
        state.failures += 1;
        state.callOff = host.after(wait, () => {
          state.callOff = null;
          void run();
        });
        return { environmentId, reason: "retrying", keys };
      }
      state.failures = 0;
      for (const key of unknown) {
        const entry = fresh[key];
        if (entry !== undefined) state.refused.set(key, stamp(entry));
      }
    }
    const partial = Object.entries(entries).flatMap(([key, entry]) =>
      state.refused.get(key) === stamp(entry) ? [key] : [],
    );
    return partial.length === 0 ? null : { environmentId, reason: "partial", keys: partial };
  };

  /** Joins with what is there: another window may have saved since this one read it. */
  const keep = async (entries: JocaPersonEntries) => {
    const joined = joinJocaPersonEntries([load(), entries]);
    if (!sameValue(joined, host.load())) await host.save(joined);
    return joined;
  };

  const pass = async () => {
    if (host.follows) {
      publish(joinJocaPersonEntries([load(), ...machinesNow().values()]));
      return;
    }
    // Windows save the settings first and this copy after, so reading it first never finds it ahead.
    const known = load();
    const local = await host.local();
    const machines = machinesNow();
    for (const [environmentId, state] of states) {
      if (machines.has(environmentId)) continue;
      state.callOff?.();
      states.delete(environmentId);
    }
    if (local === null) return;
    const plan = planPersonSync({
      known,
      local,
      machines,
      now: DateTime.formatIso(DateTime.nowUnsafe()),
    });
    // Settings first: if the app closes in between, the old value must not pass for a new choice.
    if (Object.keys(plan.adopt).length > 0) await host.adopt(plan.adopt, local);
    const entries = await keep(plan.entries);
    publish(entries);
    if (plan.conflicts.length > 0) host.onConflicts(plan.conflicts);
    const pending = await Promise.all(
      [...plan.pushes].map(([environmentId, missing]) => send(environmentId, missing)),
    );
    publish(entries, {
      pending: pending.filter((one) => one !== null),
      unsendable: plan.unsendable,
    });
  };

  const enqueue = (work: () => Promise<void>) => {
    const result = queue.then(work);
    queue = result.catch(() => undefined);
    return result;
  };

  const run = (): Promise<void> => {
    if (waiting) return queue;
    waiting = true;
    return enqueue(async () => {
      waiting = false;
      await pass();
    }).catch(host.onError);
  };

  return {
    run,
    change: (values) =>
      enqueue(async () => {
        const updatedAt = DateTime.formatIso(DateTime.nowUnsafe());
        const known = joinJocaPersonEntries([load(), ...machinesNow().values()]);
        // Only these: what other machines chose is written down after the device takes it, in `pass`.
        const newest: Record<string, JocaPersonEntry> = {};
        for (const [key, value] of Object.entries(values)) {
          newest[key] = nextJocaPersonEntry(
            key,
            known[key],
            value ?? (jocaPersonSetting(key)?.defaultValue as unknown),
            updatedAt,
          );
        }
        // The device takes it first: still on the old value, the next pass would read that as a
        // newer choice and undo this one.
        const local = (await host.local()) ?? {};
        const mine = Object.fromEntries(
          Object.keys(values).flatMap((key) =>
            Object.hasOwn(local, key) ? [[key, jocaPersonValue(newest, key)] as const] : [],
          ),
        );
        if (Object.keys(mine).length > 0) await host.adopt(mine);
        publish(await keep(newest));
        // A second window compares nothing, but may be the only one open: it sends what was chosen.
        if (host.follows) {
          await Promise.all([...machinesNow().keys()].map((id) => send(id, newest)));
        }
        await pass();
      }),
    settings: () => settings,
    status: () => status,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
