/**
 * How two copies of the person's choices become one, the same on every server and app. Joining is
 * free of order: whoever meets whom first, all end with the same choice.
 */
import {
  decodeJocaPersonText,
  JOCA_PERSON_VALUE_MAX,
  JOCA_TERMS_MAX,
  JocaPersonEntry,
  type JocaPersonEntries,
  jocaPersonSetting,
  jocaPersonValue,
  jocaPersonValueProblem,
  jocaPersonValueText,
  jocaTermKey,
  type JocaTranslatorTerm,
  SPEECH_DICTIONARY_MAX,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

type ItemVersions = NonNullable<JocaPersonEntry["items"]>;
type ItemVersion = ItemVersions[string];

interface PersonList {
  readonly idOf: (item: unknown) => string;
  /** The same id out of the words that name the item. */
  readonly idOfName: (name: string) => string;
  /** Puts back what the join of two valid lists can break. The first of `items` stays. */
  readonly tidy?: (items: ReadonlyArray<unknown>) => {
    readonly kept: ReadonlyArray<unknown>;
    readonly lost: ReadonlyArray<JocaLostVariant>;
  };
}

/** An item that is already there is replaced. */
export interface JocaPersonListEdit {
  readonly add?: ReadonlyArray<unknown> | undefined;
  readonly remove?: ReadonlyArray<string> | undefined;
}

/** A spelling that stopped being a variant of `word`: another machine uses it for something else. */
export interface JocaLostVariant {
  readonly variant: string;
  readonly word: string;
}

interface DictionaryWord {
  readonly term: string;
  readonly aliases: ReadonlyArray<string>;
}

const spelling = (text: string) => text.trim().normalize("NFC").toLocaleLowerCase();

/** A word written on one machine as a term and on another as a variant stays only as the term. */
function tidyDictionary(items: ReadonlyArray<unknown>) {
  const words = (items as ReadonlyArray<DictionaryWord>).slice(0, SPEECH_DICTIONARY_MAX);
  const lost: Array<JocaLostVariant> = [];
  const taken = new Set(words.map(({ term }) => spelling(term)));
  const kept = words.map(({ term, aliases }) => ({
    term,
    aliases: aliases.filter((variant) => {
      if (taken.has(spelling(variant))) {
        lost.push({ variant, word: term });
        return false;
      }
      taken.add(spelling(variant));
      return true;
    }),
  }));
  return { kept, lost };
}

const byItself: PersonList = { idOf: String, idOfName: String };
const LISTS: ReadonlyMap<string, PersonList> = new Map<string, PersonList>([
  ["jocaQuietExceptions", byItself],
  ["jocaMutedProjects", byItself],
  ["jocaMutedAssistants", byItself],
  [
    "speechCustomWords",
    {
      idOf: (item) => spelling((item as DictionaryWord).term),
      idOfName: spelling,
      tidy: tidyDictionary,
    },
  ],
  [
    "jocaTranslatorTerms",
    {
      idOf: (item) => jocaTermKey((item as JocaTranslatorTerm).said),
      idOfName: jocaTermKey,
      tidy: (items) => ({ kept: items.slice(0, JOCA_TERMS_MAX), lost: [] }),
    },
  ],
]);

const VERSIONS_KEPT = 12;
const REMOVED_KEPT = 200;
const NEVER = "1970-01-01T00:00:00.000Z";
const FROM_THE_START: ItemVersion = { revision: 0, updatedAt: NEVER };

const versionOf = (entry: JocaPersonEntry) => `${entry.revision}@${entry.updatedAt}`;
const revisionIn = (version: string) => Number(version.slice(0, version.indexOf("@")));
const sameValue = (a: unknown, b: unknown) => jocaPersonValueText(a) === jocaPersonValueText(b);
const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

const compareVersions = (
  a: { readonly revision: number; readonly updatedAt: string },
  b: { readonly revision: number; readonly updatedAt: string },
) => a.revision - b.revision || compareText(a.updatedAt, b.updatedAt);

/** A total order, so every machine that sees the same two choices keeps the same one. */
const compareEntries = (a: JocaPersonEntry, b: JocaPersonEntry) =>
  compareVersions(a, b) || compareText(a.value ?? "", b.value ?? "");

const lineage = (versions: Iterable<string>, own: string) =>
  [...new Set(versions)]
    .filter((version) => version !== own)
    .sort((a, b) => revisionIn(b) - revisionIn(a) || compareText(b, a))
    .slice(0, VERSIONS_KEPT);

const storedValue = (key: string, value: unknown) =>
  sameValue(value, jocaPersonSetting(key)?.defaultValue) ? null : jocaPersonValueText(value);

interface ListState {
  readonly elements: ReadonlyMap<string, unknown>;
  readonly versions: ItemVersions;
}

/** The list with a version per element, or `null` when this app cannot read it whole. */
function listState(
  key: string,
  list: PersonList,
  entry: JocaPersonEntry | undefined,
): ListState | null {
  const value =
    entry === undefined
      ? jocaPersonSetting(key)?.defaultValue
      : jocaPersonValue({ [key]: entry }, key);
  if (!Array.isArray(value) || (entry !== undefined && storedValue(key, value) !== entry.value)) {
    return null;
  }
  const elements = new Map(value.map((item) => [list.idOf(item), item] as const));
  const removed = Object.entries(entry?.items ?? {}).filter(
    ([id, version]) => version.removed === true && !elements.has(id),
  );
  const present = [...elements.keys()].map((id): [string, ItemVersion] => {
    const version = entry?.items?.[id];
    return [id, version === undefined || version.removed === true ? FROM_THE_START : version];
  });
  return { elements, versions: Object.fromEntries([...present, ...removed]) };
}

function keptVersions(versions: ReadonlyMap<string, ItemVersion>): ItemVersions {
  const removed = [...versions]
    .filter(([, version]) => version.removed === true)
    .sort(([a, x], [b, y]) => compareVersions(y, x) || compareText(a, b));
  const forgotten = new Set(removed.slice(REMOVED_KEPT).map(([id]) => id));
  return Object.fromEntries([...versions].filter(([id]) => !forgotten.has(id)));
}

/** The entry a new choice makes, made knowing `current`. */
export function nextJocaPersonEntry(
  key: string,
  current: JocaPersonEntry | undefined,
  chosenValue: unknown,
  updatedAt: string,
): JocaPersonEntry {
  // As it is read back (trimmed, no unknown fields): a list held any other way is not joined.
  const value = Option.getOrElse(
    decodeJocaPersonText(key, jocaPersonValueText(chosenValue)),
    () => chosenValue,
  );
  const revision = (current?.revision ?? 0) + 1;
  const next = {
    value: storedValue(key, value),
    revision,
    updatedAt,
    ...(current === undefined
      ? {}
      : {
          after: lineage(
            [versionOf(current), ...(current.after ?? [])],
            `${revision}@${updatedAt}`,
          ),
        }),
  };
  const list = LISTS.get(key);
  if (list === undefined) return next;
  const before = listState(key, list, current);
  const versions = new Map(Object.entries(before?.versions ?? {}));
  const now: ItemVersion = { revision, updatedAt };
  const chosen = new Map((value as ReadonlyArray<unknown>).map((item) => [list.idOf(item), item]));
  for (const [id, item] of chosen) {
    if (before?.elements.has(id) !== true || !sameValue(before.elements.get(id), item)) {
      versions.set(id, now);
    }
  }
  for (const id of before?.elements.keys() ?? []) {
    if (!chosen.has(id)) versions.set(id, { ...now, removed: true });
  }
  return { ...next, items: keptVersions(versions) };
}

function joinLists(
  key: string,
  list: PersonList,
  newest: JocaPersonEntry,
  other: JocaPersonEntry,
): {
  readonly entry: Pick<JocaPersonEntry, "value" | "items">;
  readonly lost: ReadonlyArray<JocaLostVariant>;
} {
  const mine = listState(key, list, newest);
  const theirs = listState(key, list, other);
  // Written by a newer version: joining what cannot be read would lose it.
  if (mine === null || theirs === null) {
    const { value, items } = newest;
    return { entry: { value, ...(items === undefined ? {} : { items }) }, lost: [] };
  }
  const versions = new Map<string, ItemVersion>();
  const elements = new Map<string, unknown>();
  let changed = false;
  for (const id of [
    ...mine.elements.keys(),
    ...Object.keys(mine.versions),
    ...theirs.elements.keys(),
    ...Object.keys(theirs.versions),
  ]) {
    if (versions.has(id)) continue;
    const a = mine.versions[id];
    const b = theirs.versions[id];
    const order =
      a === undefined
        ? -1
        : b === undefined
          ? 1
          : compareVersions(a, b) ||
            compareText(
              jocaPersonValueText(mine.elements.get(id) ?? null),
              jocaPersonValueText(theirs.elements.get(id) ?? null),
            );
    const from = order >= 0 ? mine : theirs;
    versions.set(id, from.versions[id]!);
    if (from.elements.has(id)) elements.set(id, from.elements.get(id));
    if (order < 0) changed = true;
  }
  if (!changed) {
    return { entry: { value: newest.value, items: keptVersions(versions) }, lost: [] };
  }
  const joined = [...elements.values()];
  const { kept, lost } = list.tidy?.(joined) ?? { kept: joined, lost: [] };
  const ids = new Set(kept.map(list.idOf));
  for (const [id, version] of versions) {
    if (version.removed !== true && !ids.has(id)) versions.delete(id);
  }
  return { entry: { value: storedValue(key, kept), items: keptVersions(versions) }, lost };
}

/** One choice out of two copies of it: a list by element, anything else the newest. */
export function joinJocaPersonEntry(
  key: string,
  a: JocaPersonEntry | undefined,
  b: JocaPersonEntry,
): JocaPersonEntry {
  if (a === undefined) return b;
  const [newest, other] = compareEntries(a, b) >= 0 ? [a, b] : [b, a];
  const after = lineage(
    [...(newest.after ?? []), ...(other.after ?? []), versionOf(other)],
    versionOf(newest),
  );
  const list = LISTS.get(key);
  return {
    ...newest,
    ...(after.length > 0 ? { after } : {}),
    ...(list === undefined ? {} : joinLists(key, list, newest, other).entry),
  };
}

/** What joining these two copies takes from the person's words without anyone choosing it. */
export function lostJocaPersonVariants(
  key: string,
  a: JocaPersonEntry | undefined,
  b: JocaPersonEntry,
): ReadonlyArray<JocaLostVariant> {
  const list = LISTS.get(key);
  if (list === undefined || a === undefined) return [];
  const [newest, other] = compareEntries(a, b) >= 0 ? [a, b] : [b, a];
  // A copy already joined into the newest one: this was said then.
  if (newest.after?.includes(versionOf(other)) || versionOf(newest) === versionOf(other)) return [];
  return joinLists(key, list, newest, other).lost;
}

export function joinJocaPersonEntries(copies: Iterable<JocaPersonEntries>): JocaPersonEntries {
  const joined: Record<string, JocaPersonEntry> = {};
  for (const copy of copies) {
    for (const [key, entry] of Object.entries(copy)) {
      joined[key] = joinJocaPersonEntry(key, joined[key], entry);
    }
  }
  return joined;
}

/** The entries of `from` that `into` lacks, or holds without everything they carry. */
export function missingJocaPersonEntries(
  from: JocaPersonEntries,
  into: JocaPersonEntries,
): JocaPersonEntries {
  return Object.fromEntries(
    Object.entries(from).filter(([key, entry]) => {
      const held = into[key];
      return (
        held !== entry &&
        (held === undefined || !sameValue(joinJocaPersonEntry(key, held, entry), held))
      );
    }),
  );
}

/** Lists join by element, so two of them never have to be chosen between. */
export const isJocaPersonList = (key: string): boolean => LISTS.has(key);

/** What `add` and `remove` make of a list, and only the items they touched. `null`: not a list. */
export function editJocaPersonList(
  key: string,
  current: unknown,
  { add = [], remove = [] }: JocaPersonListEdit,
) {
  const list = LISTS.get(key);
  if (list === undefined || !Array.isArray(current)) return null;
  const held = new Map<string, unknown>(current.map((item) => [list.idOf(item), item]));
  const touched = new Set([...remove.map(list.idOfName), ...add.map(list.idOf)]);
  const unknown = remove.filter((name) => !held.has(list.idOfName(name)));
  const of = (items: ReadonlyMap<string, unknown>) =>
    [...items].filter(([id]) => touched.has(id)).map(([, item]) => item);
  const next = new Map(held);
  for (const name of remove) next.delete(list.idOfName(name));
  for (const item of add) next.set(list.idOf(item), item);
  return { value: [...next.values()], before: of(held), after: of(next), unknown };
}

/** Two different choices, neither made knowing the other. */
export function jocaPersonEntriesClash(
  key: string,
  a: JocaPersonEntry,
  b: JocaPersonEntry,
): boolean {
  if (isJocaPersonList(key)) return false;
  if (sameValue(jocaPersonValue({ [key]: a }, key), jocaPersonValue({ [key]: b }, key)))
    return false;
  const [newest, other] = compareEntries(a, b) >= 0 ? [a, b] : [b, a];
  const seen = newest.after ?? [];
  // Further back than what it remembers: most likely an old copy, not another choice.
  const oldest = Math.min(newest.revision, ...seen.map(revisionIn));
  return !seen.includes(versionOf(other)) && other.revision >= oldest;
}

/** Whether a choice can be kept and sent: one that cannot must not hold the others back. */
export const jocaPersonValueFits = (key: string, value: unknown): boolean =>
  jocaPersonValueProblem(key, value) === null &&
  jocaPersonValueText(value).length <= JOCA_PERSON_VALUE_MAX;

/** Valid here and never sent: the address it needs does not leave this device. */
export const jocaPersonValueStaysHere = (key: string, value: unknown): boolean =>
  key === "browserSearchEngine" && value === "custom";

const isEntry = Schema.is(JocaPersonEntry);

/** Whether an entry can be this choice's: only lists carry a version per element. */
export const isJocaPersonEntryOf = (key: string, entry: JocaPersonEntry): boolean =>
  jocaPersonSetting(key) !== undefined && (entry.items === undefined || isJocaPersonList(key));

/**
 * The stored copy with only the choices that exist and can be read. It drops, among others, the
 * custom search address an earlier build carried between machines.
 */
export function readJocaPersonEntries(stored: unknown): JocaPersonEntries {
  if (typeof stored !== "object" || stored === null) return {};
  return Object.fromEntries(
    Object.entries(stored).filter(
      (pair): pair is [string, JocaPersonEntry] =>
        isEntry(pair[1]) && isJocaPersonEntryOf(pair[0], pair[1]),
    ),
  );
}

/** What the server kept as plain settings before it followed the person. */
const EARLIER_CHOICES = [
  "jocaQuietExceptions",
  "jocaMutedProjects",
  "jocaMutedAssistants",
  "jocaQuietHours",
  "jocaQuietTimeZone",
] as const;

/**
 * A settings file with those choices moved to the person's choices, or the same file when there is
 * nothing to move or drop. A choice already made there always stays.
 */
export function withPersonChoicesOf(file: unknown): unknown {
  if (typeof file !== "object" || file === null || Array.isArray(file)) return file;
  const all = file as Record<string, unknown>;
  const rest = Object.fromEntries(
    Object.entries(all).filter(
      ([key]) => !(EARLIER_CHOICES as ReadonlyArray<string>).includes(key),
    ),
  );
  // `null` was the starting value: nobody chose it, so it must not compete with a real choice.
  const earlier = Object.fromEntries(
    EARLIER_CHOICES.map((key) => [key, all[key] === null ? undefined : all[key]]),
  );
  const stored = rest.jocaPerson;
  const known = readJocaPersonEntries(stored);
  const moved = EARLIER_CHOICES.filter((key) => earlier[key] !== undefined);
  const dropped = Object.keys(stored ?? {}).length !== Object.keys(known).length;
  if (EARLIER_CHOICES.every((key) => all[key] === undefined) && !dropped) return file;
  const imported = moved
    .filter((key) => known[key] === undefined && jocaPersonValueFits(key, earlier[key]))
    .map((key) => [key, nextJocaPersonEntry(key, undefined, earlier[key], NEVER)] as const);
  return { ...rest, jocaPerson: { ...Object.fromEntries(imported), ...known } };
}
