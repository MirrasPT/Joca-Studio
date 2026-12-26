import type { JocaAudioChanged, JocaAudioTarget, JocaAudioWritten } from "@t3tools/contracts";

export function jocaAudioDestination(target: JocaAudioTarget): string {
  switch (target.kind) {
    case "thread":
      return JSON.stringify([target.kind, target.environmentId, target.threadId]);
    case "draft":
      return JSON.stringify([target.kind, target.environmentId, target.draftId]);
    case "note":
      return JSON.stringify([target.kind, target.environmentId, target.resourceRef, target.noteId]);
    case "external":
      return JSON.stringify([target.kind, target.deviceId]);
  }
}

/** Slow machines take longer than the recording, but a stuck engine still ends. */
export const jocaAudioTranscriptionLimitMs = (byteLength: number) => 15 * 60_000 + byteLength / 4;

/** Text already handed to the person no longer holds back the chat's next audios. */
const holdsPlace = (job: JocaAudioChanged) =>
  job.skipped !== true &&
  job.state !== "draft" &&
  job.state !== "delivered" &&
  job.state !== "cancelled" &&
  !(job.state === "ready" && job.intent === "review");

/**
 * The audio each chat is waiting for: the earliest recorded, whatever finished first. One the
 * person let the others pass goes whenever it can.
 */
export function jocaAudiosNextInLine(jobs: ReadonlyArray<JocaAudioChanged>): ReadonlySet<string> {
  const first = new Map<string, JocaAudioChanged>();
  for (const job of jobs) {
    if (!holdsPlace(job)) continue;
    const key = jocaAudioDestination(job.target);
    const head = first.get(key);
    if (!head || job.sequence < head.sequence) first.set(key, job);
  }
  const next = new Set([...first.values()].map(({ jobId }) => jobId));
  for (const { jobId, skipped } of jobs) if (skipped) next.add(jobId);
  return next;
}

/** The whole message: the dictated words between what the person had already written. */
export const jocaAudioWords = (written: JocaAudioWritten | undefined, words: string): string =>
  written ? `${written.before}${words.trim()}${written.after}` : words;

/** What the person had typed, without the spaces that made room for the dictated words. */
export const jocaAudioTyped = ({ before, after }: JocaAudioWritten): string =>
  (/\s$/.test(before) && /^\s/.test(after) ? before + after.slice(1) : before + after).trim();
