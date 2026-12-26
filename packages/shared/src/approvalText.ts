// What a card draws of the text it asks a yes for, shared with the server, which takes no yes for a
// text the card would cut.

export interface ApprovalTextPart {
  readonly text: string;
  /** Set when `text` names a character a screen would not draw. */
  readonly named?: true;
}

// Control, format, separator and ignorable characters draw as nothing or as a blank box, and some
// reorder the text beside them. A line feed and a tab draw as themselves and are not in the set.
const UNDRAWN = /[\0-\x08\x0B-\x1F\x7F-\x9F\p{Zl}\p{Zp}\p{Cf}\p{Default_Ignorable_Code_Point}]/gu;
const UNDRAWN_NAMES: Readonly<Record<string, string>> = {
  "\r": "\\r",
  "\b": "\\b",
  "\u001B": "\\e",
};
const PICTOGRAPH = /^\p{Extended_Pictographic}$/u;
// The pictographic range also holds code points reserved for emoji that do not exist yet.
const EMOJI = /^\p{Emoji}$/u;
const SKIN_TONE_BASE = /^\p{Emoji_Modifier_Base}$/u;
const JOINER = 0x200d;
const TEXT_SELECTOR = 0xfe0e;
const EMOJI_SELECTOR = 0xfe0f;
const KEYCAP = 0x20e3;

const isSkinTone = (codePoint: number) => codePoint >= 0x1f3fb && codePoint <= 0x1f3ff;
// An emoji that is not a skin tone, which only colours the emoji before it.
const isPicture = (codePoint: number) => {
  if (codePoint < 0 || isSkinTone(codePoint)) return false;
  const character = String.fromCodePoint(codePoint);
  return PICTOGRAPH.test(character) && EMOJI.test(character);
};
// A digit, # or *.
const isKeycapBase = (codePoint: number) =>
  (codePoint >= 0x30 && codePoint <= 0x39) || codePoint === 0x23 || codePoint === 0x2a;

/** The code point that ends at `end`, or -1 at the start of the text. */
function codePointBefore(text: string, end: number): number {
  if (end <= 0) return -1;
  const unit = text.charCodeAt(end - 1);
  if (unit >= 0xdc00 && unit <= 0xdfff && end >= 2) {
    const lead = text.charCodeAt(end - 2);
    if (lead >= 0xd800 && lead <= 0xdbff) return text.codePointAt(end - 2) ?? unit;
  }
  return unit;
}

/**
 * Whether the undrawn character at `index` is part of an emoji: a joiner directly between two
 * emoji, or a presentation selector directly after an emoji or in a keycap. It reads at most two
 * code points before the character and one after it.
 */
function isInsideEmoji(text: string, index: number, codePoint: number): boolean {
  if (codePoint !== JOINER && codePoint !== EMOJI_SELECTOR && codePoint !== TEXT_SELECTOR) {
    return false;
  }
  const before = codePointBefore(text, index);
  const after = text.codePointAt(index + 1) ?? -1;
  if (codePoint !== JOINER) {
    return (
      isPicture(before) ||
      (codePoint === EMOJI_SELECTOR && isKeycapBase(before) && after === KEYCAP)
    );
  }
  if (!isPicture(after)) return false;
  if (isPicture(before)) return true;
  // The emoji before the joiner may end in its emoji selector or its skin tone.
  const base = codePointBefore(text, index - (before > 0xffff ? 2 : 1));
  if (before === EMOJI_SELECTOR) return isPicture(base);
  return isSkinTone(before) && base >= 0 && SKIN_TONE_BASE.test(String.fromCodePoint(base));
}

export interface ApprovalTextLimit {
  /** UTF-16 units of the text a card shows at most, its beginning and its end together. */
  readonly length: number;
  /** Runs of named characters, each one element in a card, shown at most in the beginning. */
  readonly namedRuns: number;
  /** UTF-16 units of the end of the text shown at most when the text is cut. */
  readonly tailLength: number;
  /** Runs of named characters shown at most in the end. */
  readonly tailNamedRuns: number;
}

// A card draws one element per run of named characters and lays the whole text out at once, so
// both are bounded: measured in Chromium, the web card at these limits renders in about 100 ms,
// and past them the time grows in step with the text. The end comes out of the same 100,000
// units (some 1,250 full lines, 50 of them the end) and adds at most a tenth to the elements.
const APPROVAL_TEXT_LIMIT: ApprovalTextLimit = {
  length: 100_000,
  namedRuns: 2_000,
  tailLength: 4_000,
  tailNamedRuns: 200,
};

export interface ApprovalTextScan {
  /** The text, or its shown beginning when it is cut. A run of named characters is one part. */
  readonly parts: ReadonlyArray<ApprovalTextPart>;
  /** The shown end of a cut text. Empty when the text is not cut. */
  readonly tail: ReadonlyArray<ApprovalTextPart>;
  /** UTF-16 units of the text that `parts` covers. */
  readonly shownLength: number;
  /** UTF-16 units between the beginning and the end that no part covers. 0 when not cut. */
  readonly hiddenLength: number;
  /** UTF-16 units of the whole text. */
  readonly length: number;
}

const isLowSurrogate = (unit: number) => unit >= 0xdc00 && unit <= 0xdfff;
const isHighSurrogate = (unit: number) => unit >= 0xd800 && unit <= 0xdbff;
/** Whether `index` is between the two halves of one code point. */
const splitsCodePoint = (text: string, index: number) =>
  index > 0 &&
  index < text.length &&
  isLowSurrogate(text.charCodeAt(index)) &&
  isHighSurrogate(text.charCodeAt(index - 1));

/**
 * `shown` in parts, each character a screen would not draw replaced by its name, up to
 * `namedRuns` runs. `starts[i]` is where part `i` begins in `shown` and `stop` where the parts
 * end. One pass: the work per character does not depend on what surrounds it.
 */
function scanApprovalText(shown: string, namedRuns: number) {
  const parts: ApprovalTextPart[] = [];
  const starts: number[] = [];
  let stop = shown.length;
  let end = 0;
  let names = "";
  let namesStart = 0;
  let runs = 0;
  for (const match of shown.matchAll(UNDRAWN)) {
    const [character] = match;
    const codePoint = character.codePointAt(0) ?? 0;
    if (isInsideEmoji(shown, match.index, codePoint)) continue;
    if (match.index > end || names === "") {
      if (runs === namedRuns) {
        stop = match.index;
        break;
      }
      if (names !== "") {
        parts.push({ text: names, named: true });
        starts.push(namesStart);
      }
      if (match.index > end) {
        parts.push({ text: shown.slice(end, match.index) });
        starts.push(end);
      }
      names = "";
      namesStart = match.index;
      runs += 1;
    }
    names +=
      UNDRAWN_NAMES[character] ?? `U+${codePoint.toString(16).toUpperCase().padStart(4, "0")}`;
    end = match.index + character.length;
  }
  if (names !== "") {
    parts.push({ text: names, named: true });
    starts.push(namesStart);
  }
  if (end < stop) {
    parts.push({ text: shown.slice(end, stop) });
    starts.push(end);
  }
  return { parts, starts, stop };
}

/**
 * Approval text in parts, each character a screen would not draw replaced by its name. Text that
 * passes `limit` is cut in the middle: `parts` is its beginning and `tail` its end, so what the
 * text ends with is always shown. Only the shown text is read, in one pass, and a cut never falls
 * inside a code point.
 */
export function approvalTextParts(
  text: string,
  limit: ApprovalTextLimit = APPROVAL_TEXT_LIMIT,
): ApprovalTextScan {
  const { length } = text;
  const tailLength = Math.max(0, Math.min(limit.tailLength, limit.length));
  let headEnd = length > limit.length ? Math.max(0, limit.length - tailLength) : length;
  if (splitsCodePoint(text, headEnd)) headEnd -= 1;
  const head = scanApprovalText(headEnd < length ? text.slice(0, headEnd) : text, limit.namedRuns);
  if (head.stop === length) {
    return { parts: head.parts, tail: [], shownLength: length, hiddenLength: 0, length };
  }

  let tailStart = Math.max(head.stop, length - tailLength);
  if (splitsCodePoint(text, tailStart)) tailStart += 1;
  const end = scanApprovalText(text.slice(tailStart), Number.POSITIVE_INFINITY);
  // Past its runs the end keeps the last of them: it starts after the run before those.
  let first = 0;
  for (let index = end.parts.length - 1, runs = 0; index >= 0; index -= 1) {
    if (!end.parts[index]?.named) continue;
    if (runs === limit.tailNamedRuns) {
      first = index + 1;
      break;
    }
    runs += 1;
  }
  const tail = first === 0 ? end.parts : end.parts.slice(first);
  tailStart += end.starts[first] ?? end.stop;

  // The end begins where the beginning stopped: nothing is hidden, so the text is not cut.
  if (tailStart === head.stop) {
    return {
      parts: [...head.parts, ...tail],
      tail: [],
      shownLength: length,
      hiddenLength: 0,
      length,
    };
  }
  return {
    parts: head.parts,
    tail,
    shownLength: head.stop,
    hiddenLength: tailStart - head.stop,
    length,
  };
}

/** Whether a card would leave part of `text` out: then it can only be declined. */
export const textoCortado = (text: string): boolean => approvalTextParts(text).hiddenLength > 0;

/** Whether `text` has a character that draws as nothing or turns the text around it. A card names it. */
export const temSinaisEscondidos = (text: string): boolean => {
  const { parts, tail } = approvalTextParts(text);
  return [...parts, ...tail].some(({ named }) => named === true);
};

const BESIDE_A_COMMAND: ReadonlySet<string> = new Set([
  "command",
  "description",
  "timeout",
  "run_in_background",
]);

/** Whether `shown` says all that a tool's `input` runs: its command, with nothing that changes it. */
export const showsWholeCommand = (input: unknown, shown: string | undefined): boolean =>
  typeof input === "object" &&
  input !== null &&
  "command" in input &&
  typeof input.command === "string" &&
  input.command.trim() !== "" &&
  input.command === shown &&
  Object.keys(input).every((field) => BESIDE_A_COMMAND.has(field));

/** Longer than a card shows, nobody could read it before saying yes. */
const ARGUMENTS_MAX = 20_000;

/** The `callArguments` of an approval item: all that `input` has, or nothing when it says nothing. */
export const callArguments = (input: unknown): { readonly callArguments?: string } => {
  if (typeof input !== "object" || input === null || Object.keys(input).length === 0) return {};
  try {
    const text = JSON.stringify(input);
    return text.length > ARGUMENTS_MAX ? {} : { callArguments: text };
  } catch {
    return {};
  }
};

/** The header of a file in a context diff; its hunks open with a range between the same signs. */
const CONTEXT_FILE = /^\*\*\* (?!\d+(?:,\d+)? \*{4}$)(.+)$/u;
/** Of a line of a diff that names files on its own, the names as they are written. */
const namesOfLine = (line: string): ReadonlyArray<string> | null => {
  const both = /^diff --git[ \t](.+)$/u.exec(line)?.[1];
  if (both !== undefined) {
    const halves = /^("(?:\\.|[^"\\])*"|a\/.*?) ("(?:\\.|[^"\\])*"|b\/.*)$/u.exec(both);
    return halves === null ? [both] : [halves[1]!, halves[2]!];
  }
  const one =
    /^(?:(?:rename|copy) (?:from|to)[ \t]|Index:[ \t]?|diff --(?:cc|combined)[ \t])(.+)$/u.exec(
      line,
    )?.[1];
  if (one !== undefined) return [one];
  // `diff -u old new`: which words are files is not worth telling.
  if (/^diff[ \t]./u.test(line)) return [line.slice(5)];
  // One side is enough; in a context diff, a line like it opens a hunk.
  return /^(?:---|\+\+\+)[ \t](?!\d+(?:,\d+)? -{4}$)/u.test(line) ? [sideName(line)] : null;
};
/** Of `--- name`, `+++ name` or `*** name`: a tab ends the name. */
const sideName = (line: string): string => line.slice(4).split("\t")[0]!;

/**
 * The lines of a diff that name files, and the names as they are written. What a hunk adds or
 * removes may look like one of them, so its lines are counted; but a count that is not true, or a
 * hunk right after them, tells that they do name a file.
 */
export const diffFiles = (
  text: string,
): { readonly lines: ReadonlyArray<string>; readonly names: ReadonlyArray<string> } => {
  const all = text.split(/\r?\n/u);
  /** The lines that belong to a hunk, by the count it opened with. */
  const inHunk = new Set<number>();
  for (let index = 0; index < all.length; index += 1) {
    const hunk = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/u.exec(all[index]!);
    if (hunk === null) continue;
    let [before, after] = [Number(hunk[1] ?? 1), Number(hunk[2] ?? 1)];
    let end = index + 1;
    for (; (before > 0 || after > 0) && /^(?:[-+ \\]|$)/u.test(all[end] ?? "@"); end += 1) {
      if (!/^[+\\]/u.test(all[end]!)) before -= 1;
      if (!/^[-\\]/u.test(all[end]!)) after -= 1;
    }
    if (before !== 0 || after !== 0) continue;
    for (let line = index + 1; line < end; line += 1) inHunk.add(line);
    index = end - 1;
  }
  const lines = new Map<number, ReadonlyArray<string>>();
  for (const [index, line] of all.entries()) {
    const inside = inHunk.has(index);
    // `patch` takes a diff with blanks before it.
    const bare = line.trimStart();
    const own = inside ? null : namesOfLine(bare);
    if (own !== null) lines.set(index, own);
    const next = all[index + 1] ?? "";
    if (inside) {
      if (
        /^---[ \t]/u.test(line) &&
        /^\+\+\+[ \t]/u.test(next) &&
        all[index + 2]?.startsWith("@@") === true
      ) {
        for (const at of [index, index + 1]) lines.set(at, [sideName(all[at]!)]);
      }
    } else if (CONTEXT_FILE.test(bare) && /^\s*---[ \t]/u.test(next)) {
      lines.set(index, [sideName(bare)]);
    }
  }
  const found = [...lines].sort(([a], [b]) => a - b);
  return { lines: found.map(([at]) => all[at]!), names: found.flatMap(([, names]) => names) };
};

const PATCH_HEADER = /^\s*\*\*\*/u;
const SHORT_LENGTH = 200;
const shortened = (value: unknown): unknown => {
  if (typeof value === "string") {
    if (value.length <= 500) return value;
    const headers = [
      ...value.split("\n").filter((line) => PATCH_HEADER.test(line)),
      ...diffFiles(value).lines,
    ];
    // One line alone would pass for a path; no path ends in a break.
    return headers.length > 0 ? `${headers.join("\n")}\n` : `${value.slice(0, SHORT_LENGTH)}…`;
  }
  if (Array.isArray(value)) return value.map(shortened);
  return typeof value === "object" && value !== null
    ? Object.fromEntries(Object.entries(value).map(([name, field]) => [name, shortened(field)]))
    : value;
};

/** Whether a text may be what `fileCallArguments` left of a longer one. */
export const maybeShortened = (text: string): boolean =>
  (text.length === SHORT_LENGTH + 1 && text.endsWith("…")) || PATCH_HEADER.test(text);

/**
 * The same for a change of files, which names them whatever its size: with too much written in it,
 * what it writes is cut and every field stays, with the files a patch or a diff names. Cut, a card cannot take a yes for it.
 */
export const fileCallArguments = (
  input: unknown,
): { readonly callArguments?: string; readonly callArgumentsCut?: true } => {
  const whole = callArguments(input);
  if (whole.callArguments !== undefined) return whole;
  try {
    const cut = callArguments(shortened(input));
    return cut.callArguments === undefined ? {} : { ...cut, callArgumentsCut: true };
  } catch {
    return {};
  }
};
