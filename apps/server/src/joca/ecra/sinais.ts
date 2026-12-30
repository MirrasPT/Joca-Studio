/**
 * Local 4-signal fusion (deictics, clicks, dwells, visual screen changes),
 * 1 FPS timestamp snapping and sentence segmentation.
 */
import type {
  JocaScreenElementBounds,
  JocaScreenMomentReason,
  JocaScreenMouseClick,
  JocaScreenMouseSample,
  JocaScreenRawElement,
  JocaScreenTimeline,
  JocaScreenTranscriptWord,
} from "@t3tools/contracts";
import { normalizeScreenWord } from "@t3tools/shared/jocaEcraClock";
import { type ScreenTexts, screenTexts } from "./textos.ts";

export interface ScreenDwell {
  readonly t0Ms: number;
  readonly t1Ms: number;
  readonly midMs: number;
  readonly x: number;
  readonly y: number;
  readonly element: JocaScreenRawElement | null;
}

export interface ScreenVisualChange {
  readonly tMs: number;
  readonly ratio: number;
  readonly bbox: JocaScreenElementBounds;
}

export interface SelectedScreenMoment {
  readonly timestampMs: number;
  readonly score?: number;
  readonly motivos: ReadonlyArray<JocaScreenMomentReason>;
  readonly palavraDeitica: string | null;
  readonly frase: string;
  readonly descricao: string;
  readonly cursor?: { readonly x: number; readonly y: number; readonly clique: boolean };
}

/** More pictures than this cost the agent more than they tell it; the video has the rest. */
const MAX_SCREEN_MOMENTS = 20;
const SPREAD_PARTS = 5;
/** Further than this from a sample, nobody knows where the mouse was. */
const FOLLOWED_WITHIN_MS = 1500;

interface DeicticHit {
  readonly tMs: number;
  readonly t1Ms: number;
  palavra: string;
  readonly norm: string;
  readonly phrase: string;
  penalizeDiscourse: boolean;
}

const DEICTIC_WORDS = new Set([
  // Portuguese (pt-PT)
  "aqui",
  "ali",
  "ca",
  "isto",
  "nisto",
  "disto",
  "este",
  "esta",
  "estes",
  "estas",
  "neste",
  "nesta",
  "deste",
  "desta",
  "aquele",
  "aquela",
  "aquilo",
  "naquele",
  "naquela",
  // English
  "here",
  "this",
  "that",
  "these",
  "those",
]);

const NEUTRAL_FOLLOWERS = new Set([
  "acontece",
  "pontos",
  "coisas",
  "problemas",
  "video",
  "curto",
  "happens",
  "points",
  "things",
  "video",
]);

/** A drag this soon after a moment is the selection that moment is about. */
const DRAG_LEAD_MS = 1500;
/** What the screen takes to show a selection once the button is let go. */
const DRAG_SETTLED_MS = 150;
/** Screen changes are read this often, so each happened within half of it of its time. */
const CHANGE_STEP_MS = 500;
/** How long a video takes to sharpen once the screen stops moving. */
const SHARP_AFTER_MS = 1000;
/** Waiting longer than this shows something else, not the same thing sharper. */
const SHARP_WAIT_MAX_MS = 2500;
/** The tracker reads the name of the window in front about this often. */
const WINDOW_READ_MS = 500;

/**
 * Text is not selected while it is still being dragged over: a moment during a drag, or just before
 * one with no click of its own, happens when the button is let go.
 */
export function afterDrag(timeline: JocaScreenTimeline, tsMs: number): number {
  const clicks = timeline.clicks.filter((c) => !c.mark);
  const drags = clicks.flatMap((c) =>
    c.upMs !== undefined && c.upMs > c.tMs ? [{ from: c.tMs, to: c.upMs }] : [],
  );
  const held = drags.find((d) => d.from <= tsMs && tsMs < d.to + DRAG_SETTLED_MS);
  const justClicked = clicks.some((c) => {
    const done = Math.max(c.tMs, c.upMs ?? c.tMs);
    return done <= tsMs && tsMs - done < DRAG_LEAD_MS;
  });
  const drag =
    held ??
    (justClicked ? undefined : drags.find((d) => d.from > tsMs && d.from - tsMs <= DRAG_LEAD_MS));
  if (!drag) return tsMs;
  return Math.min(timeline.durationMs || Number.POSITIVE_INFINITY, drag.to + DRAG_SETTLED_MS);
}

/** Whether the tracker could tell which window was in front, which only some computers do. */
const namesWindows = (timeline: JocaScreenTimeline): boolean =>
  timeline.samples.some((s) => s.element?.app || s.element?.windowTitle);

/** Until when the screen of `tsMs` is known to stay: the next press, or another window in front. */
function sameScreenUntilMs(timeline: JocaScreenTimeline, tsMs: number): number {
  const press = timeline.clicks.find((c) => !c.mark && c.tMs > tsMs)?.tMs;
  let front: string | null = null;
  for (const { tMs, element } of timeline.samples) {
    if (!element?.app && !element?.windowTitle) continue;
    const name = `${element.app ?? ""}\n${element.windowTitle ?? ""}`;
    if (tMs <= tsMs) front = name;
    else if (front !== null && name !== front) {
      return Math.min(press ?? tMs, tMs - WINDOW_READ_MS);
    }
  }
  return press ?? Number.POSITIVE_INFINITY;
}

/**
 * Right after the screen moves, the video is still soft. Gives where in the video to cut the picture
 * of `tsMs` from: about a second after that movement, never past the screen it belongs to.
 */
export function sharpFrameMs(
  tsMs: number,
  screenChanges: ReadonlyArray<ScreenVisualChange>,
  timeline: JocaScreenTimeline,
  untilMs: number,
): number {
  const now = tsMs + CHANGE_STEP_MS / 2;
  let last = screenChanges.findLastIndex((c) => c.tMs <= now);
  if (last < 0) return tsMs;
  // A scroll is one change after another. A switch of window looks the same, so a movement is only
  // followed past the moment when the window names would show one.
  const follow = namesWindows(timeline);
  while (
    last + 1 < screenChanges.length &&
    screenChanges[last + 1]!.tMs - screenChanges[last]!.tMs <= CHANGE_STEP_MS &&
    (follow || screenChanges[last + 1]!.tMs <= now)
  ) {
    last += 1;
  }
  const stopped = screenChanges[last]!.tMs;
  const sharp = stopped + SHARP_AFTER_MS;
  if (sharp - tsMs > SHARP_WAIT_MAX_MS) return tsMs;
  const next = screenChanges[last + 1]?.tMs ?? Number.POSITIVE_INFINITY;
  const frame = Math.min(
    sharp,
    next - CHANGE_STEP_MS / 2 - 50,
    untilMs,
    sameScreenUntilMs(timeline, tsMs),
  );
  // Cut short while still moving, a later picture is no sharper, only different.
  return frame > Math.max(tsMs, stopped) ? frame : tsMs;
}

/**
 * The tracker names what is under the mouse only now and then, so each sample in between inherits
 * the last answer while the mouse stays inside it. An explicit `null` means nothing was there.
 */
export function carryKnownElements(timeline: JocaScreenTimeline): JocaScreenTimeline {
  let last: JocaScreenRawElement | null = null;
  const samples = timeline.samples.map((sample) => {
    if (sample.element !== undefined) {
      last = sample.element;
      return sample;
    }
    const box = last?.bounds;
    if (
      box &&
      (sample.x < box.x ||
        sample.y < box.y ||
        sample.x > box.x + box.width ||
        sample.y > box.y + box.height)
    ) {
      last = null;
    }
    return last ? { ...sample, element: last } : sample;
  });
  return { ...timeline, samples };
}

export function detectDwells(
  timeline: JocaScreenTimeline,
  minMs = 450,
  maxRadiusPx = 14,
): ReadonlyArray<ScreenDwell> {
  const samples = timeline.samples;
  if (samples.length === 0) return [];
  const dwells: Array<ScreenDwell> = [];
  let i = 0;
  const n = samples.length;
  while (i < n) {
    const start = samples[i]!;
    let j = i + 1;
    while (j < n) {
      const cur = samples[j]!;
      if (Math.hypot(cur.x - start.x, cur.y - start.y) > maxRadiusPx) break;
      j += 1;
    }
    const end = samples[j - 1]!;
    if (end.tMs - start.tMs >= minMs) {
      const mid = samples[Math.floor((i + j - 1) / 2)]!;
      dwells.push({
        t0Ms: start.tMs,
        t1Ms: end.tMs,
        midMs: Math.floor((start.tMs + end.tMs) / 2),
        x: Math.round(mid.x),
        y: Math.round(mid.y),
        element: mid.element ?? null,
      });
    }
    i = Math.max(i + 1, j);
  }
  return dwells;
}

function detectDeictics(words: ReadonlyArray<JocaScreenTranscriptWord>): ReadonlyArray<DeicticHit> {
  const hits: Array<DeicticHit> = [];
  for (let idx = 0; idx < words.length; idx += 1) {
    const w = words[idx]!;
    const norm = normalizeScreenWord(w.palavra);
    // Without its accent "está" (is) reads as "esta" (this one).
    if (!DEICTIC_WORDS.has(norm) || /está/i.test(w.palavra.normalize("NFC"))) continue;
    const nextWords: Array<string> = [];
    for (let k = idx + 1; k < Math.min(words.length, idx + 4); k += 1) {
      nextWords.push(normalizeScreenWord(words[k]!.palavra));
    }
    const phraseParts: Array<string> = [];
    for (let k = Math.max(0, idx - 6); k < Math.min(words.length, idx + 12); k += 1) {
      phraseParts.push(words[k]!.palavra);
    }
    const penalizeDiscourse = nextWords.slice(0, 2).some((nw) => NEUTRAL_FOLLOWERS.has(nw));
    hits.push({
      tMs: Math.round(w.t0Ms),
      t1Ms: Math.round(w.t1Ms),
      palavra: w.palavra,
      norm,
      phrase: phraseParts.join(" "),
      penalizeDiscourse,
    });
  }
  return hits;
}

function sampleMouseAt(timeline: JocaScreenTimeline, tsMs: number): JocaScreenMouseSample | null {
  const samples = timeline.samples;
  if (samples.length === 0) return null;
  let best = samples[0]!;
  let bestDiff = Math.abs(best.tMs - tsMs);
  for (let i = 1; i < samples.length; i += 1) {
    const s = samples[i]!;
    const diff = Math.abs(s.tMs - tsMs);
    if (diff < bestDiff) {
      best = s;
      bestDiff = diff;
    }
  }
  return best;
}

/** Where the mouse was, or `null` when it was not being followed at that moment. */
function followedMouseAt(timeline: JocaScreenTimeline, tsMs: number): JocaScreenMouseSample | null {
  const sample = sampleMouseAt(timeline, tsMs);
  return sample && Math.abs(sample.tMs - tsMs) <= FOLLOWED_WITHIN_MS ? sample : null;
}

/** Refines a 1 FPS video-model timestamp to the local moment when the cursor lands on an element. */
export function snapTimestampToMouse(
  timeline: JocaScreenTimeline,
  tsMs: number,
  windowBeforeMs = 400,
  windowAfterMs = 950,
): number {
  const samples = timeline.samples;
  if (samples.length === 0) return tsMs;
  const cur = sampleMouseAt(timeline, tsMs);
  if (cur?.element) return tsMs;
  let best: JocaScreenMouseSample | null = null;
  let bestDiff = Number.POSITIVE_INFINITY;
  for (const s of samples) {
    if (s.tMs < tsMs - windowBeforeMs || s.tMs > tsMs + windowAfterMs) continue;
    if (!s.element) continue;
    const diff = Math.abs(s.tMs - tsMs);
    if (diff < bestDiff) {
      best = s;
      bestDiff = diff;
    }
  }
  return best ? Math.round(best.tMs) : tsMs;
}

export function lookupCursorAndElement(
  timeline: JocaScreenTimeline,
  tsMs: number,
): {
  readonly cursor: { readonly x: number; readonly y: number; readonly clique: boolean } | null;
  readonly element: JocaScreenRawElement | null;
} {
  const sample = followedMouseAt(timeline, tsMs);
  const click = timeline.clicks.find(
    (c) => !c.mark && tsMs >= c.tMs - 750 && tsMs <= Math.max(c.tMs, c.upMs ?? c.tMs) + 750,
  );
  return {
    cursor: sample && {
      x: Math.round(sample.x),
      y: Math.round(sample.y),
      clique: click !== undefined,
    },
    element: sample?.element ?? click?.element ?? null,
  };
}

export function selectLocalMoments(
  words: ReadonlyArray<JocaScreenTranscriptWord>,
  timeline: JocaScreenTimeline,
  dwells: ReadonlyArray<ScreenDwell>,
  screenChanges: ReadonlyArray<ScreenVisualChange>,
  texts: ScreenTexts = screenTexts("pt"),
): ReadonlyArray<SelectedScreenMoment> {
  const deictics = detectDeictics(words);
  const clicks = timeline.clicks.filter((c) => !c.mark);

  // Group deictics spoken within 2.5 s in the same phrase (e.g. "nisto aqui em cima").
  const merged: Array<DeicticHit> = [];
  for (const d of deictics) {
    const prev = merged.at(-1);
    if (prev && d.tMs - prev.tMs < 2500) {
      prev.palavra = `${prev.palavra}/${d.palavra}`;
      prev.penalizeDiscourse = prev.penalizeDiscourse && d.penalizeDiscourse;
    } else {
      merged.push({ ...d });
    }
  }

  interface Candidate extends SelectedScreenMoment {
    readonly score: number;
    readonly selector: string | null;
    readonly at: { readonly x: number; readonly y: number } | null;
  }

  const candidates: Array<Candidate> = [];

  for (const d of merged) {
    const tRef = d.tMs;
    const nearClicks = clicks.filter(
      (c) => (c.upMs ?? c.tMs) - tRef >= -2200 && c.tMs - tRef <= 2500,
    );
    const nearDwells = dwells.filter((dw) => dw.t0Ms <= tRef + 2200 && dw.t1Ms >= tRef - 1200);
    const nearChanges = screenChanges.filter(
      (sc) => sc.tMs - tRef >= -2600 && sc.tMs - tRef <= 2200,
    );

    let chosenMs = tRef;
    if (nearDwells.length > 0) {
      let bestDw = nearDwells[0]!;
      let bestKeyA = bestDw.t1Ms >= tRef ? 1 : 0;
      let bestKeyB = Math.min(bestDw.t1Ms, tRef + 2000) - Math.max(bestDw.t0Ms, tRef - 500);
      for (let i = 1; i < nearDwells.length; i += 1) {
        const dw = nearDwells[i]!;
        const keyA = dw.t1Ms >= tRef ? 1 : 0;
        const keyB = Math.min(dw.t1Ms, tRef + 2000) - Math.max(dw.t0Ms, tRef - 500);
        if (keyA > bestKeyA || (keyA === bestKeyA && keyB > bestKeyB)) {
          bestDw = dw;
          bestKeyA = keyA;
          bestKeyB = keyB;
        }
      }
      if (bestDw.t0Ms <= tRef && tRef <= bestDw.t1Ms) {
        chosenMs = Math.min(bestDw.t1Ms - 100, tRef + 250);
      } else {
        chosenMs = Math.min(bestDw.t1Ms - 100, bestDw.t0Ms + 350);
      }
    } else if (nearClicks.length > 0) {
      chosenMs = nearClicks.at(-1)!.tMs + 150;
    }
    // A word said while selecting, or just before, is about what ends up selected.
    const selected = afterDrag(timeline, tRef);
    chosenMs = selected === tRef ? afterDrag(timeline, chosenMs) : selected;

    const s = followedMouseAt(timeline, chosenMs);
    const elem = s?.element ?? null;
    const at = s && { x: Math.round(s.x), y: Math.round(s.y) };

    const motivos: Array<JocaScreenMomentReason> = ["deitico"];
    let score = 2.0;
    if (d.penalizeDiscourse) score -= 1.8;
    if (nearClicks.length > 0) {
      motivos.push("clique");
      score += 1.5;
    }
    if (nearDwells.length > 0) {
      motivos.push("paragem");
      score += 1.5;
    }
    if (nearChanges.length > 0) {
      motivos.push("mudanca_ecra");
      score += 1.2;
    }
    if (elem !== null) score += 1.0;

    if (score < 3.0) continue;

    // A window title alone does not say where in it.
    const target =
      elem && elem.role !== "window"
        ? `${elem.role ?? texts.element} «${elem.text ?? ""}»${elem.selector ? ` (${elem.selector})` : ""}`
        : at && texts.point(at.x, at.y);

    candidates.push({
      timestampMs: Math.max(0, Math.round(chosenMs)),
      score: Math.round(score * 100) / 100,
      motivos,
      palavraDeitica: d.palavra,
      frase: d.phrase,
      descricao: target ? texts.pointedAt(d.palavra, target) : texts.said(d.palavra),
      selector: elem?.selector ?? null,
      at,
    });
  }

  // Also capture strong visual changes even without a spoken deictic (e.g., silent error toast).
  for (const sc of screenChanges) {
    if (sc.ratio >= 0.03 && !candidates.some((c) => Math.abs(c.timestampMs - sc.tMs) < 4500)) {
      const atMs = afterDrag(timeline, sc.tMs + 300);
      const s = followedMouseAt(timeline, atMs);
      // A window title alone says nothing about where to look.
      if (s?.element?.selector) {
        const elem = s.element;
        candidates.push({
          timestampMs: Math.max(0, Math.round(atMs)),
          score: 2.5,
          motivos: ["mudanca_ecra"],
          palavraDeitica: null,
          frase: "",
          descricao: `${texts.changed((sc.ratio * 100).toFixed(1))}${elem.text ? ` «${elem.text}»` : ""}`,
          selector: elem.selector ?? null,
          at: { x: Math.round(s.x), y: Math.round(s.y) },
        });
      }
    }
  }

  // When recording without DOM element metadata (non-browser windows), fallback to explicit clicks.
  if (candidates.length === 0 && clicks.length > 0) {
    for (const click of clicks) {
      const atMs = afterDrag(timeline, click.tMs + 120);
      // A drag points at where it ended, not where it was pressed.
      const moved = atMs === click.tMs + 120 ? null : followedMouseAt(timeline, atMs);
      const at = followedMouseAt(timeline, click.tMs)
        ? { x: Math.round(moved?.x ?? click.x), y: Math.round(moved?.y ?? click.y) }
        : null;
      const nearestWord = words.find((w) => Math.abs(w.t0Ms - click.tMs) <= 2500);
      candidates.push({
        timestampMs: Math.max(0, Math.round(atMs)),
        score: 3.0,
        motivos: ["clique"],
        palavraDeitica: nearestWord ? nearestWord.palavra : null,
        frase: "",
        descricao: at ? texts.clickAt(at.x, at.y) : texts.clicked,
        selector: click.element?.selector ?? null,
        at,
      });
    }
  }

  // Non-maximum suppression: 3.5 s temporal window & 7.5 s same-target suppression.
  candidates.sort((a, b) => b.score - a.score || a.timestampMs - b.timestampMs);
  const kept: Array<Candidate> = [];
  for (const cand of candidates) {
    const tooCloseTime = kept.some((k) => Math.abs(cand.timestampMs - k.timestampMs) < 3500);
    const sameTargetSoon = kept.some(
      (k) =>
        Math.abs(cand.timestampMs - k.timestampMs) < 7500 &&
        !cand.motivos.includes("mudanca_ecra") &&
        ((cand.selector !== null && cand.selector === k.selector) ||
          (cand.at !== null &&
            k.at !== null &&
            Math.hypot(cand.at.x - k.at.x, cand.at.y - k.at.y) < 40)),
    );
    if (!tooCloseTime && !sameTargetSoon) kept.push(cand);
  }
  kept.sort((a, b) => a.timestampMs - b.timestampMs);
  return kept.map(({ selector: _s, at: _at, ...moment }) => moment);
}

/** Above any signal, so a moment the person marked is the last one to be left out. */
const MARKED_SCORE = 10;
const MARKED_JOINS_WITHIN_MS = 2500;

/** Every marked moment gets its picture, however the others were chosen. */
export function addMarkedMoments(
  moments: ReadonlyArray<SelectedScreenMoment>,
  words: ReadonlyArray<JocaScreenTranscriptWord>,
  timeline: JocaScreenTimeline,
  texts: ScreenTexts = screenTexts("pt"),
): ReadonlyArray<SelectedScreenMoment> {
  const result = [...moments];
  for (const mark of timeline.clicks) {
    if (!mark.mark) continue;
    const near = result.findIndex(
      (m) =>
        !m.motivos.includes("marca") &&
        Math.abs(m.timestampMs - mark.tMs) <= MARKED_JOINS_WITHIN_MS,
    );
    const at = followedMouseAt(timeline, mark.tMs) && { x: mark.x, y: mark.y };
    const found = result[near];
    const marked: SelectedScreenMoment = {
      ...(found ?? {
        palavraDeitica: null,
        frase: words
          .filter((w) => Math.abs(w.t0Ms - mark.tMs) <= 3000)
          .map((w) => w.palavra)
          .join(" "),
        descricao: at ? texts.markedAt(at.x, at.y) : texts.marked,
      }),
      timestampMs: mark.tMs,
      score: MARKED_SCORE,
      motivos: [...(found?.motivos ?? []), "marca"],
    };
    if (found) result[near] = marked;
    else result.push(marked);
  }
  return result.sort((a, b) => a.timestampMs - b.timestampMs);
}

/** Keeps what the person marked, then the strongest moments of equal parts of the recording. */
export function limitMoments(
  moments: ReadonlyArray<SelectedScreenMoment>,
  durationMs: number,
  max = MAX_SCREEN_MOMENTS,
): ReadonlyArray<SelectedScreenMoment> {
  if (moments.length <= max) return moments;
  const marked = moments.filter((moment) => moment.motivos.includes("marca"));
  const allMarkedFit = marked.length < max;
  const kept = allMarkedFit ? [...marked] : [];
  const rest = allMarkedFit ? moments.filter((moment) => !marked.includes(moment)) : marked;
  const parts = Array.from({ length: SPREAD_PARTS }, (): Array<SelectedScreenMoment> => []);
  for (const moment of [...rest].sort((a, b) => (b.score ?? 0) - (a.score ?? 0))) {
    const part = Math.floor((moment.timestampMs / Math.max(1, durationMs)) * SPREAD_PARTS);
    parts[Math.min(SPREAD_PARTS - 1, part)]!.push(moment);
  }
  for (let turn = 0; kept.length < max; turn += 1) {
    for (const part of parts) {
      const next = part[turn];
      if (next && kept.length < max) kept.push(next);
    }
  }
  return kept.sort((a, b) => a.timestampMs - b.timestampMs);
}

/** Supplements 1 FPS model output with sharp local visual spikes that may have happened between frames. */
export function supplementMissedFastChanges(
  modelMoments: ReadonlyArray<SelectedScreenMoment>,
  screenChanges: ReadonlyArray<ScreenVisualChange>,
  timeline: JocaScreenTimeline,
  texts: ScreenTexts = screenTexts("pt"),
): ReadonlyArray<SelectedScreenMoment> {
  const extras: Array<SelectedScreenMoment> = [];
  for (const sc of screenChanges) {
    if (sc.ratio < 0.04) continue;
    const alreadyCovered =
      modelMoments.some((m) => Math.abs(m.timestampMs - sc.tMs) < 2500) ||
      extras.some((m) => Math.abs(m.timestampMs - sc.tMs) < 3500);
    if (alreadyCovered) continue;
    const s = followedMouseAt(timeline, sc.tMs + 150);
    extras.push({
      timestampMs: Math.max(0, Math.round(sc.tMs + 150)),
      score: 1,
      motivos: ["mudanca_ecra"],
      palavraDeitica: null,
      frase: "",
      descricao: texts.changed((sc.ratio * 100).toFixed(1)),
      ...(s ? { cursor: { x: Math.round(s.x), y: Math.round(s.y), clique: false } } : {}),
    });
  }
  return [...modelMoments, ...extras].sort((a, b) => a.timestampMs - b.timestampMs);
}

/** Shifts, filters and redacts a timeline so nothing from cut intervals can survive. */
export function trimScreenTimeline(
  timeline: JocaScreenTimeline,
  trimStartMs: number,
  trimEndMs: number | null,
): JocaScreenTimeline {
  const start = Math.max(0, Math.round(trimStartMs));
  const end =
    trimEndMs !== null ? Math.min(timeline.durationMs, Math.round(trimEndMs)) : timeline.durationMs;
  const safeEnd = Math.max(start, end);
  const cut = start > 0 || safeEnd < timeline.durationMs;

  const samples: Array<JocaScreenMouseSample> = [];
  const cutTitles = new Set<string>();
  const cutApps = new Set<string>();
  const keptTitles = new Set<string>();
  const keptApps = new Set<string>();

  for (const s of timeline.samples) {
    const title = s.element?.windowTitle?.trim();
    const app = s.element?.app?.trim();
    if (s.tMs < start || s.tMs > safeEnd) {
      if (title) cutTitles.add(title);
      if (app) cutApps.add(app);
      continue;
    }
    if (title) keptTitles.add(title);
    if (app) keptApps.add(app);
    samples.push({ ...s, tMs: Math.max(0, s.tMs - start) });
  }

  const clicks: Array<JocaScreenMouseClick> = [];
  for (const c of timeline.clicks) {
    const title = c.element?.windowTitle?.trim();
    const app = c.element?.app?.trim();
    if (c.tMs < start || c.tMs > safeEnd) {
      if (title) cutTitles.add(title);
      if (app) cutApps.add(app);
      continue;
    }
    if (title) keptTitles.add(title);
    if (app) keptApps.add(app);
    clicks.push({
      ...c,
      tMs: Math.max(0, c.tMs - start),
      ...(c.upMs === undefined ? {} : { upMs: Math.max(0, Math.min(c.upMs, safeEnd) - start) }),
    });
  }

  let nextWindowTitle = timeline.windowTitle;
  let nextAppName = timeline.appName;
  let nextPageUrl = timeline.pageUrl;

  if (cut) {
    const firstKeptTitle = [...keptTitles][0];
    const firstKeptApp = [...keptApps][0];
    if (firstKeptTitle) {
      nextWindowTitle = firstKeptTitle;
    } else if (nextWindowTitle && cutTitles.has(nextWindowTitle.trim())) {
      nextWindowTitle = undefined;
    }
    if (firstKeptApp) {
      nextAppName = firstKeptApp;
    } else if (nextAppName && cutApps.has(nextAppName.trim())) {
      nextAppName = undefined;
    }
    if (cutTitles.size > 0 && (!nextWindowTitle || nextWindowTitle !== timeline.windowTitle)) {
      nextPageUrl = undefined;
    }
  }

  return {
    width: timeline.width,
    height: timeline.height,
    durationMs: Math.max(0, safeEnd - start),
    ...(nextAppName ? { appName: nextAppName } : {}),
    ...(nextWindowTitle ? { windowTitle: nextWindowTitle } : {}),
    ...(nextPageUrl ? { pageUrl: nextPageUrl } : {}),
    samples,
    clicks,
  };
}
