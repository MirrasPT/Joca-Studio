/**
 * One memory shared by several machines, fact by fact. Joining two copies gives the same result in
 * any order and any number of times, so machines that saw the same changes end equal. Each fact
 * counts its own changes; a machine's clock only decides between two that count the same.
 */
import type { JocaMemoryAside, JocaMemoryFact, JocaMemoryState } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

const MAX_SEEN = 20;
/**
 * What was deleted is remembered so a machine that was away does not bring it back. The cap only
 * keeps a copy small enough to send (about half a megabyte): years of deletions by one person.
 */
const MAX_DELETED = 2000;
const SEPARATOR_LENGTH = 3;

export const EMPTY_MEMORY: JocaMemoryState = { facts: [], aside: [] };

/**
 * 53 bits, enough to tell versions of one person's notes apart. It hides a text from someone who
 * reads a file, not from someone who sets out to guess it.
 */
export function digest(text: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    a = Math.imul(a ^ code, 2654435761);
    b = Math.imul(b ^ code, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const newestFirst = (a: { at: string; id: string }, b: { at: string; id: string }) =>
  byText(b.at, a.at) || byText(b.id, a.id);

const versionOf = ({ id, n, at, text, out }: Omit<JocaMemoryFact, "version" | "seen" | "since">) =>
  digest(JSON.stringify([id, n, at, text, out]));

const wins = (a: JocaMemoryFact, b: JocaMemoryFact): boolean => {
  if (a.n !== b.n) return a.n > b.n;
  if ((a.text === null) !== (b.text === null)) return a.text !== null;
  if (a.at !== b.at) return a.at > b.at;
  return a.version > b.version;
};

/**
 * What the person said of one text travels among the facts left out, as items with no text: only a
 * digest of it, so every machine knows the answer and none has to keep what was destroyed.
 */
const DESTROYED = "largado:";
const PLAIN = "normal:";
/** A corrected figure is kept under both its texts. */
const FIGURE = "figura:";

/** The id one keeps once the person deleted it for good: both its texts were in the other. */
export const forgottenFigure = (id: string) => `${FIGURE}${digest(id)}`;

const answered = (aside: Iterable<JocaMemoryAside>, prefix: string) => {
  const answers = new Map<string, string>();
  for (const { id, text, at } of aside) {
    if (text !== "" || !id.startsWith(prefix)) continue;
    const which = id.slice(prefix.length).split(":")[0]!;
    if ((answers.get(which) ?? "") < at) answers.set(which, at);
  }
  return answers;
};

/** The digests of the texts the person destroyed, and when. */
export const destroyedTexts = (state: Pick<JocaMemoryState, "aside">) =>
  answered(state.aside, DESTROYED);
/** The digests of the texts the person said are no password, and did not destroy since. */
export const plainTexts = (state: Pick<JocaMemoryState, "aside">) => {
  const destroyed = destroyedTexts(state);
  return new Map(
    [...answered(state.aside, PLAIN)].filter(([which, at]) => (destroyed.get(which) ?? "") < at),
  );
};

/** A corrected figure deleted here or on another machine keeps neither of its texts, not in its id. */
const withoutForgottenFigures = (
  aside: ReadonlyArray<JocaMemoryAside>,
): ReadonlyArray<JocaMemoryAside> => {
  const named = ({ id }: JocaMemoryAside) => id.startsWith(FIGURE) && id.includes("→");
  if (!aside.some(named)) return aside;
  const forgotten = new Set(
    aside
      .filter(({ id, text }) => text === "" && id.startsWith(FIGURE))
      .map((item) => (named(item) ? forgottenFigure(item.id) : item.id)),
  );
  if (forgotten.size === 0) return aside;
  return aside.map((item) => {
    const id = named(item) ? forgottenFigure(item.id) : item.id;
    return forgotten.has(id) ? { ...item, id, text: "" } : item;
  });
};

/** Nothing set aside before its text was destroyed keeps it, in its text or in its id. */
const withoutDestroyed = (aside: Iterable<JocaMemoryAside>): ReadonlyArray<JocaMemoryAside> => {
  const all = [...aside];
  const destroyed = answered(all, DESTROYED);
  if (destroyed.size === 0) return all;
  const gone = (text: string, at: string) => (destroyed.get(digest(text)) ?? "") >= at;
  return all.map((item) => {
    const named =
      item.id.startsWith(FIGURE) &&
      item.id
        .slice(FIGURE.length)
        .split("→")
        .some((text) => gone(text, item.at));
    const text = item.text !== "" && gone(item.text, item.at) ? "" : item.text;
    if (!named && text === item.text) return item;
    return { ...item, text, id: named ? forgottenFigure(item.id) : item.id };
  });
};

const normal = (
  facts: Iterable<JocaMemoryFact>,
  aside: Iterable<JocaMemoryAside>,
): JocaMemoryState => {
  const all = [...facts];
  const deleted = all.filter(({ text }) => text === null).sort(newestFirst);
  const texts = new Map<string, JocaMemoryAside>();
  for (const item of withoutForgottenFigures(withoutDestroyed(aside))) {
    if (texts.get(item.id)?.text !== "") texts.set(item.id, item);
  }
  const asides = [...texts.values()].sort(newestFirst);
  return {
    facts: [...all.filter(({ text }) => text !== null), ...deleted.slice(0, MAX_DELETED)].sort(
      (a, b) => byText(a.id, b.id),
    ),
    // A text stays until the person deletes it for good, which leaves it empty.
    aside: [
      ...asides.filter(({ text }) => text !== ""),
      ...asides.filter(({ text }) => text === "").slice(0, MAX_DELETED),
    ],
  };
};

/** What one side changed stays changed; when both changed one fact, the other text is set aside. */
export function joinMemories(a: JocaMemoryState, b: JocaMemoryState): JocaMemoryState {
  const facts = new Map(a.facts.map((fact) => [fact.id, fact]));
  const aside = [...a.aside, ...b.aside];
  for (const theirs of b.facts) {
    const mine = facts.get(theirs.id);
    if (mine === undefined) {
      facts.set(theirs.id, theirs);
      continue;
    }
    if (mine.version === theirs.version) continue;
    const [stays, leaves] = wins(mine, theirs) ? [mine, theirs] : [theirs, mine];
    facts.set(theirs.id, {
      ...stays,
      seen: [...new Set([...stays.seen, leaves.version, ...leaves.seen])].slice(0, MAX_SEEN),
    });
    if (
      leaves.text !== null &&
      leaves.text !== stays.text &&
      !stays.seen.includes(leaves.version)
    ) {
      aside.push({ id: `${leaves.id}:${leaves.version}`, at: leaves.at, text: leaves.text });
    }
  }
  return normal(facts.values(), aside);
}

/** The same on two machines exactly when they hold the same. */
export const memoryStateId = ({ facts, aside }: JocaMemoryState): string =>
  facts.length + aside.length === 0
    ? ""
    : digest(
        [
          ...facts.map(({ version }) => version),
          "|",
          ...aside.map(({ id, text }) => (text === "" ? `${id}-` : id)),
        ].join(),
      );

const lengthOf = (text: string) => Array.from(text).length;

export interface MemoryView {
  /** What the memory holds, in the order it was written. */
  readonly entries: ReadonlyArray<string>;
  /** What did not fit, newest first: it waits for the person. */
  readonly left: ReadonlyArray<JocaMemoryFact>;
}

const NOTHING_HIDDEN: ReadonlySet<string> = new Set();

/** `hidden`: texts this machine keeps to itself as not in the memory, without telling the others. */
export function viewMemory(
  state: JocaMemoryState,
  limit: number,
  hidden = NOTHING_HIDDEN,
): MemoryView {
  const inside = new Map<string, JocaMemoryFact>();
  let used = -SEPARATOR_LENGTH;
  const live = state.facts
    .filter(({ text }) => text !== null && !hidden.has(text))
    .sort(newestFirst);
  for (const fact of live) {
    const text = fact.text!;
    if (fact.out || inside.has(text)) continue;
    const size = lengthOf(text) + SEPARATOR_LENGTH;
    if (used + size > limit) continue;
    used += size;
    inside.set(text, fact);
  }
  const left = new Map(
    live.filter(({ text }) => !inside.has(text!)).map((fact) => [fact.text!, fact]),
  );
  return {
    entries: [...inside.values()]
      .sort((a, b) => byText(a.since, b.since) || byText(a.id, b.id))
      .map(({ text }) => text!),
    left: [...left.values()],
  };
}

const iso = (at: number) => DateTime.formatIso(DateTime.makeUnsafe(at));

const changed = (
  fact: JocaMemoryFact,
  at: number,
  change: Partial<Pick<JocaMemoryFact, "text" | "out">>,
): JocaMemoryFact => {
  const next = { ...fact, ...change, n: fact.n + 1, at: iso(at) };
  return {
    ...next,
    version: versionOf(next),
    seen: [fact.version, ...fact.seen].slice(0, MAX_SEEN),
  };
};

/** The state once the memory holds exactly `wanted`; the same object when it already did. */
export function writeMemory(
  state: JocaMemoryState,
  wanted: ReadonlyArray<string>,
  options: {
    readonly at: number;
    readonly limit: number;
    /** Entries that are the same fact in other words. */
    readonly edited?: ReadonlyArray<{ readonly from: string; readonly to: string }> | undefined;
    readonly hidden?: ReadonlySet<string> | undefined;
  },
): JocaMemoryState {
  const { at, limit, hidden } = options;
  const { entries } = viewMemory(state, limit, hidden);
  const facts = new Map(state.facts.map((fact) => [fact.id, fact]));
  const withText = (text: string) => [...facts.values()].filter((fact) => fact.text === text);
  let touched = false;
  const change = (fact: JocaMemoryFact, how: Partial<Pick<JocaMemoryFact, "text" | "out">>) => {
    touched = true;
    facts.set(fact.id, changed(fact, at, how));
  };
  const before = new Set(entries);
  const after = new Set(wanted);

  for (const { from, to } of options.edited ?? []) {
    if (!after.has(to) || after.has(from) || withText(to).length > 0) continue;
    const fact = withText(from).find(({ out }) => !out);
    if (fact !== undefined) change(fact, { text: to });
  }
  for (const fact of facts.values()) {
    if (fact.text === null || after.has(fact.text) || hidden?.has(fact.text)) continue;
    if (before.has(fact.text)) change(fact, { text: null, out: false });
    // It did not fit: from here on it stays out until the person says so.
    else if (!fact.out) change(fact, { out: true });
  }
  let since = Math.max(at, ...[...facts.values()].map((fact) => Date.parse(fact.since) + 1));
  for (const text of after) {
    const same = withText(text);
    if (same.some(({ out }) => !out)) continue;
    if (same[0] !== undefined) {
      change(same[0], { out: false });
      continue;
    }
    const fact = { n: 1, at: iso(at), since: iso(since), text, out: false };
    const id = digest(`${fact.since}\n${text}`);
    touched = true;
    facts.set(id, { ...fact, id, version: versionOf({ ...fact, id }), seen: [] });
    since += 1;
  }
  return touched ? normal(facts.values(), state.aside) : state;
}

/** The person said no to one that did not fit; its text can still be brought back. */
export function dropLeftFact(state: JocaMemoryState, id: string, at: number): JocaMemoryState {
  const dropped = state.facts.find((fact) => fact.id === id);
  if (dropped === undefined || dropped.text === null) return state;
  const { text, version } = dropped;
  return normal(
    state.facts.map((fact) =>
      fact.text === text ? changed(fact, at, { text: null, out: false }) : fact,
    ),
    [...state.aside, { id: `${id}:${version}`, at: iso(at), text }],
  );
}

/** Deletes a text everywhere, with nothing left to bring back: only when the person says so. */
export function forgetText(state: JocaMemoryState, text: string, at: number): JocaMemoryState {
  return normal(
    state.facts.map((fact) =>
      fact.text === text ? changed(fact, at, { text: null, out: false }) : fact,
    ),
    state.aside.map((item) => (item.text === text ? { ...item, text: "" } : item)),
  );
}

/** Deletes for good one of the texts set aside, on every machine that joins. */
export const forgetAside = (state: JocaMemoryState, id: string): JocaMemoryState =>
  normal(
    state.facts,
    state.aside.map((item) => (item.id === id ? { ...item, text: "" } : item)),
  );

/**
 * A text set aside for the person to say what it is; nothing when it already waits there. `written`
 * is when it was, so a machine where it was destroyed after that takes it out of here too.
 */
export function setAside(state: JocaMemoryState, text: string, written: string): JocaMemoryState {
  if (state.aside.some((item) => item.text === text)) return state;
  const which = digest(text);
  const destroyed = destroyedTexts(state).get(which);
  // Written again since, by a clock that is behind.
  const at =
    destroyed === undefined || destroyed < written ? written : iso(Date.parse(destroyed) + 1);
  return normal(state.facts, [...state.aside, { id: `${DESTROYED}${which}:${at}`, at, text }]);
}

/** `forgetText`, and every machine that joins takes the text out of all else it keeps. */
export function destroyText(state: JocaMemoryState, text: string, at: number): JocaMemoryState {
  const forgotten = forgetText(state, text, at);
  // Later than any change it answers to, even one from a machine whose clock is ahead.
  const plain = `${PLAIN}${digest(text)}`;
  const last = [...state.facts, ...state.aside]
    .filter((item) => item.text === text || item.id.startsWith(plain))
    .reduce((latest, item) => (item.at > latest ? item.at : latest), iso(at));
  return normal(forgotten.facts, [
    ...forgotten.aside,
    { id: `${DESTROYED}${digest(text)}:${last}`, at: last, text: "" },
  ]);
}

/** The person said it is no password: from here on it is a text like any other. */
export function markPlain(state: JocaMemoryState, text: string, at: number): JocaMemoryState {
  const which = digest(text);
  if (plainTexts(state).has(which)) return state;
  const destroyed = destroyedTexts(state).get(which);
  // Said again after it was destroyed: a new answer, later than that even by a clock behind.
  const when =
    destroyed === undefined || destroyed < iso(at) ? iso(at) : iso(Date.parse(destroyed) + 1);
  const id = `${PLAIN}${which}${destroyed === undefined ? "" : `:${when}`}`;
  return normal(state.facts, [...state.aside, { id, at: when, text: "" }]);
}
