/**
 * Monotonic logical clock and coordinate transforms for screen recording and live screen sharing.
 * All timestamps exclude paused intervals so video, audio, mouse samples and moments stay aligned.
 */
import type { JocaScreenTranscriptSegment, JocaScreenTranscriptWord } from "@t3tools/contracts";

export interface JocaScreenRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface JocaScreenClockSnapshot {
  readonly started: boolean;
  readonly paused: boolean;
  readonly elapsedMs: number;
  readonly pausedTotalMs: number;
}

export interface JocaScreenClock {
  readonly start: (nowMs?: number) => void;
  readonly pause: (nowMs?: number) => number;
  readonly resume: (nowMs?: number) => number;
  readonly now: (nowMs?: number) => number;
  readonly isPaused: () => boolean;
  readonly isStarted: () => boolean;
  readonly snapshot: (nowMs?: number) => JocaScreenClockSnapshot;
}

/**
 * Creates a single monotonic clock shared by video, microphone PCM, mouse samples and clicks.
 * Any time spent paused is subtracted so the output timeline stays strictly contiguous.
 */
export function createJocaScreenClock(initialElapsedMs = 0): JocaScreenClock {
  let started = initialElapsedMs > 0;
  let paused = false;
  let startedAtMs = 0;
  let pausedAtMs: number | null = null;
  let pausedTotalMs = 0;
  let baseElapsedMs = Math.max(0, Math.round(initialElapsedMs));
  let lastEmittedMs = baseElapsedMs;

  const compute = (nowMs: number): number => {
    if (!started) return baseElapsedMs;
    const effectiveNow = paused && pausedAtMs !== null ? pausedAtMs : nowMs;
    const raw = baseElapsedMs + Math.max(0, Math.round(effectiveNow - startedAtMs - pausedTotalMs));
    if (raw > lastEmittedMs) lastEmittedMs = raw;
    return lastEmittedMs;
  };

  return {
    start(nowMs = performance.now()) {
      started = true;
      paused = false;
      startedAtMs = nowMs;
      pausedAtMs = null;
      pausedTotalMs = 0;
      lastEmittedMs = baseElapsedMs;
    },
    pause(nowMs = performance.now()) {
      if (!started) return baseElapsedMs;
      const elapsed = compute(nowMs);
      if (!paused) {
        paused = true;
        pausedAtMs = nowMs;
      }
      return elapsed;
    },
    resume(nowMs = performance.now()) {
      if (!started) return baseElapsedMs;
      if (paused && pausedAtMs !== null) {
        pausedTotalMs += Math.max(0, nowMs - pausedAtMs);
        pausedAtMs = null;
        paused = false;
      }
      return compute(nowMs);
    },
    now(nowMs = performance.now()) {
      return compute(nowMs);
    },
    isPaused() {
      return paused;
    },
    isStarted() {
      return started;
    },
    snapshot(nowMs = performance.now()) {
      return {
        started,
        paused,
        elapsedMs: compute(nowMs),
        pausedTotalMs: Math.round(
          pausedTotalMs + (paused && pausedAtMs !== null ? Math.max(0, nowMs - pausedAtMs) : 0),
        ),
      };
    },
  };
}

/** Converts absolute screen coordinates into region-relative pixels and normalized [0..1] values. */
export function projectPointToRegion(
  screenX: number,
  screenY: number,
  region: JocaScreenRect,
  outputWidth: number,
  outputHeight: number,
): {
  readonly inside: boolean;
  readonly x: number;
  readonly y: number;
  readonly normX: number;
  readonly normY: number;
} {
  const safeW = Math.max(1, region.width);
  const safeH = Math.max(1, region.height);
  const relX = screenX - region.x;
  const relY = screenY - region.y;
  const inside = relX >= 0 && relY >= 0 && relX <= safeW && relY <= safeH;
  const normX = Math.max(0, Math.min(1, relX / safeW));
  const normY = Math.max(0, Math.min(1, relY / safeH));
  return {
    inside,
    x: Math.round(normX * Math.max(1, outputWidth)),
    y: Math.round(normY * Math.max(1, outputHeight)),
    normX: Math.round(normX * 10_000) / 10_000,
    normY: Math.round(normY * 10_000) / 10_000,
  };
}

/** Formats milliseconds as MM:SS for transcripts, review controls and moment labels. */
export function formatScreenTimestamp(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  const minutes = Math.floor(seconds / 60);
  const rem = seconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
}

export function normalizeScreenWord(word: string): string {
  return word
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]/g, "");
}

// Past this the comparison table is too big; the text is then spread evenly over the same time.
const MAX_ALIGN_CELLS = 16_000_000;

/** Pairs `[heard, corrected]` of the longest common run of equal words. */
function matchingWords(heard: ReadonlyArray<string>, corrected: ReadonlyArray<string>) {
  const cols = corrected.length + 1;
  if (heard.length * cols > MAX_ALIGN_CELLS) return [];
  const table = new Uint16Array((heard.length + 1) * cols);
  for (let i = heard.length - 1; i >= 0; i -= 1) {
    for (let j = corrected.length - 1; j >= 0; j -= 1) {
      table[i * cols + j] =
        heard[i] === corrected[j]
          ? table[(i + 1) * cols + j + 1]! + 1
          : Math.max(table[(i + 1) * cols + j]!, table[i * cols + j + 1]!);
    }
  }
  const pairs: Array<readonly [number, number]> = [];
  for (let i = 0, j = 0; i < heard.length && j < corrected.length;) {
    if (heard[i] === corrected[j]) pairs.push([i++, j++]);
    else if (table[(i + 1) * cols + j]! >= table[i * cols + j + 1]!) i += 1;
    else j += 1;
  }
  return pairs;
}

/**
 * Ties a corrected transcript to the times of the words that were heard. With `wholeSpan`, a word
 * that was not heard as written takes all the time it may belong to, so a cut near it drops it.
 */
export function alignCorrectedText(
  words: ReadonlyArray<JocaScreenTranscriptWord>,
  corrected: string,
  { wholeSpan = false }: { readonly wholeSpan?: boolean } = {},
): ReadonlyArray<JocaScreenTranscriptWord> {
  const tokens = corrected.split(/\s+/).filter(Boolean);
  if (words.length === 0 || tokens.length === 0) return [];
  const key = (word: string) => normalizeScreenWord(word) || word;
  const anchors = [
    ...matchingWords(
      words.map((w) => key(w.palavra)),
      tokens.map(key),
    ),
    [words.length, tokens.length] as const,
  ];
  const out: Array<JocaScreenTranscriptWord> = [];
  let fromHeard = 0;
  let fromToken = 0;
  for (const [heard, token] of anchors) {
    // Words between two anchors share the time of what was heard there, or the gap itself.
    const gap = words.slice(fromHeard, heard);
    const start = gap[0]?.t0Ms ?? words[fromHeard - 1]?.t1Ms ?? words[0]!.t0Ms;
    const end = Math.max(start, gap.at(-1)?.t1Ms ?? words[heard]?.t0Ms ?? start);
    // An added word was heard nowhere: it goes only along with both of its neighbours.
    const from = gap[0] ?? words[fromHeard - 1] ?? words[heard]!;
    const to = gap.at(-1) ?? words[heard] ?? words[fromHeard - 1]!;
    const count = token - fromToken;
    for (let k = 0; k < count; k += 1) {
      out.push({
        palavra: tokens[fromToken + k]!,
        t0Ms: wholeSpan ? from.t0Ms : Math.round(start + ((end - start) * k) / count),
        t1Ms: wholeSpan ? to.t1Ms : Math.round(start + ((end - start) * (k + 1)) / count),
      });
    }
    if (token < tokens.length) out.push({ ...words[heard]!, palavra: tokens[token]! });
    fromHeard = heard + 1;
    fromToken = token + 1;
  }
  return out;
}

/** A shorter cut at the end is the slider's step or the video's rounding, not a choice. */
const END_SLACK_MS = 500;

/** Where the recording is cut at the end, or `null` when it goes to the end. */
export function screenCutEnd(endMs: number | null | undefined, durationMs: number): number | null {
  return endMs != null && endMs <= durationMs - END_SLACK_MS ? endMs : null;
}

/** The part of a recording that stays, in the times of the uncut video. */
export interface ScreenCut {
  readonly startMs: number;
  readonly endMs: number | null;
}

/** A word on the edge may have been cut in half, so only the ones wholly inside stay. */
export function screenWordsInCut(
  words: ReadonlyArray<JocaScreenTranscriptWord>,
  { startMs, endMs }: ScreenCut,
): Array<JocaScreenTranscriptWord> {
  return words.filter((w) => w.t0Ms >= startMs && (endMs === null || w.t1Ms <= endMs));
}

const joinWords = (words: ReadonlyArray<JocaScreenTranscriptWord>) =>
  words.map((w) => w.palavra).join(" ");

/** What was heard in the part that stays. */
export function screenHeardInCut(
  text: string,
  words: ReadonlyArray<JocaScreenTranscriptWord>,
  cut: ScreenCut,
): string {
  return cut.startMs <= 0 && cut.endMs === null ? text : joinWords(screenWordsInCut(words, cut));
}

/** What the person typed, with the cut they were looking at while typing it. */
export interface ScreenTextEdit {
  readonly text: string;
  readonly cut: ScreenCut;
  /** The words of the whole recording it was typed over; `null` means the ones heard. */
  readonly over: ReadonlyArray<JocaScreenTranscriptWord> | null;
}

const sameCut = (a: ScreenCut, b: ScreenCut) => a.startMs === b.startMs && a.endMs === b.endMs;

/** The whole recording's words with that text in the place of what it was typed over. */
function editedWords(
  edit: ScreenTextEdit,
  base: ReadonlyArray<JocaScreenTranscriptWord>,
): Array<JocaScreenTranscriptWord> {
  const { startMs, endMs } = edit.cut;
  const inside = screenWordsInCut(base, edit.cut);
  const typed =
    inside.length > 0
      ? alignCorrectedText(inside, edit.text, { wholeSpan: true })
      : edit.text
          .split(/\s+/)
          .filter(Boolean)
          .map((palavra) => ({ palavra, t0Ms: startMs, t1Ms: endMs ?? Number.MAX_SAFE_INTEGER }));
  return [
    ...base.filter((w) => w.t0Ms < startMs),
    ...typed,
    ...base.filter((w) => w.t0Ms >= startMs && endMs !== null && w.t1Ms > endMs),
  ];
}

/** The person's text for the part that stays now: what may belong to a cut part is left out. */
export function screenEditInCut(
  edit: ScreenTextEdit,
  heard: ReadonlyArray<JocaScreenTranscriptWord>,
  cut: ScreenCut,
): string {
  const base = edit.over ?? heard;
  // With no words heard, the text is a note of theirs that belongs to no moment.
  if (sameCut(edit.cut, cut) || base.length === 0) return edit.text;
  return joinWords(screenWordsInCut(editedWords(edit, base), cut));
}

/** The next edit, keeping what was corrected in parts the person cannot see now. */
export function editScreenText(
  previous: ScreenTextEdit | null,
  text: string,
  heard: ReadonlyArray<JocaScreenTranscriptWord>,
  cut: ScreenCut,
): ScreenTextEdit {
  if (!previous) return { text, cut, over: null };
  if (sameCut(previous.cut, cut)) return { text, cut, over: previous.over };
  const base = previous.over ?? heard;
  return { text, cut, over: base.length === 0 ? null : editedWords(previous, base) };
}

/** Groups words into the sentences a person clicks to jump in the video. */
export function splitWordsIntoSentences(
  words: ReadonlyArray<JocaScreenTranscriptWord>,
): Array<JocaScreenTranscriptSegment> {
  if (words.length === 0) return [];
  const out: Array<JocaScreenTranscriptSegment> = [];
  let buf: Array<JocaScreenTranscriptWord> = [];
  for (let idx = 0; idx < words.length; idx += 1) {
    const w = words[idx]!;
    buf.push(w);
    const trimmed = w.palavra.trimEnd();
    const endsPunct = trimmed.endsWith(".") || trimmed.endsWith("!") || trimmed.endsWith("?");
    const nextGap = idx + 1 < words.length ? words[idx + 1]!.t0Ms - w.t1Ms : 0;
    if (endsPunct || nextGap >= 850 || idx === words.length - 1) {
      out.push({
        id: `seg_${String(out.length + 1).padStart(2, "0")}`,
        t0Ms: Math.round(buf[0]!.t0Ms),
        t1Ms: Math.round(buf.at(-1)!.t1Ms),
        texto: buf
          .map((x) => x.palavra)
          .join(" ")
          .trim(),
        momentosIds: [],
      });
      buf = [];
    }
  }
  return out;
}
