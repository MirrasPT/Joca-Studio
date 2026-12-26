/** This window's audio queue: what the microphone hands over, and where each text ends up. */
import { knownServerClock } from "@t3tools/client-runtime/clock";
import { translatorMode } from "@t3tools/client-runtime/state/joca-compositor";
import { personSync } from "../definicoes/pessoa";
import type {
  JocaAudioQueue,
  JocaAudioUnsaved,
  JocaPendingAudio,
} from "@t3tools/client-runtime/state/joca-audio";
import {
  createJocaAudioAtoms,
  jocaChatAfterMove,
  startJocaAudioQueue,
  takesJocaAudios,
} from "@t3tools/client-runtime/state/joca-audio-link";
import { jocaAudiosOfChat } from "@t3tools/client-runtime/state/joca-audio";
import {
  jocaAudioAlreadyBack,
  jocaAudioWritten,
  typedSince,
} from "@t3tools/client-runtime/state/joca-audio-written";
import { resolveTranscriptCommit } from "@t3tools/client-runtime/voice-input";
import type { EnvironmentId, JocaAudioTarget } from "@t3tools/contracts";
import { encodeSpeechPcm16 } from "@t3tools/shared/speech";

import {
  type ComposerThreadTarget,
  type DraftId,
  flushComposerDrafts,
  readComposerDraftPrompt,
  resolveLiveComposerDraftTarget,
  useComposerDraftStore,
} from "../../composerDraftStore";
import { connectionAtomRuntime } from "../../connection/runtime";
import { randomUUID } from "../../lib/utils";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { cleanupContext, type QueuedVoiceRecording } from "../../speech/voiceInputSession";
import { readThreadShell } from "../../state/entities";
import { environmentPresentations } from "../../state/presentation";
import { localEnvironmentIdAtom } from "../../state/primaryEnvironment";
import { transcribeOnThisComputer } from "./esteComputador";
import { keepAside, recoverRecordings } from "./guardarGravacao";
import { jocaAudioDoor } from "./porta";
import { jocaAudioStorage, ownJocaAudio } from "./armazenamento";
import { holdText, returnHeldTexts } from "./textoGuardado";

const atoms = createJocaAudioAtoms(
  connectionAtomRuntime,
  environmentPresentations.presentationsAtom,
);

let queue: JocaAudioQueue | null = null;
/** Where each recording started in its editor. After a restart its text goes to the draft's end. */
const editors = new Map<string, QueuedVoiceRecording>();

/** A send that has not emptied the draft by then was held back or failed. */
const SEND_CLEARS_MS = 10_000;

type ThreadTarget = Extract<JocaAudioTarget, { readonly kind: "thread" }>;

const canTakeFromQueue = (environmentId: EnvironmentId): boolean =>
  takesJocaAudios(
    appAtomRegistry.get(environmentPresentations.presentationAtom(environmentId))?.serverConfig ??
      null,
  );

const jocaAudioQueueAt = (machineId: EnvironmentId | null): boolean =>
  queue !== null &&
  machineId !== null &&
  appAtomRegistry.get(atoms.machinesAtom).includes(machineId);

async function queueJocaAudio(
  machineId: EnvironmentId,
  target: ThreadTarget,
  recording: QueuedVoiceRecording,
): Promise<JocaAudioUnsaved | undefined> {
  if (!queue) throw new Error("The audio queue is not running.");
  const jobId = randomUUID();
  const audio = encodeSpeechPcm16(recording.samples);
  const { direct, draft, chat, sent, options } = recording;
  const written =
    direct && sent ? jocaAudioWritten(draft, sent, options.speechLanguage) : undefined;
  const device = deviceName();
  const saidAt = knownServerClock(target.environmentId, recording.startedAt);
  if (!direct) editors.set(jobId, recording);
  return queue.add({
    machineId,
    audio,
    recording: {
      jobId,
      target,
      sequence: recording.startedAt,
      source: "dictation",
      translatorMode: translatorMode(target, personSync.settings().jocaTranslatorMode),
      intent: direct ? "send" : "draft",
      assetRef: `audio:${jobId}`,
      encoding: "pcm16",
      byteLength: audio.byteLength,
      options,
      cleanup: recording.cleanup,
      ...direct,
      ...(written ? { written } : {}),
      ...(device ? { device } : {}),
      ...(saidAt === undefined ? {} : { saidAt }),
    },
    ...(recording.cleanup
      ? { context: { draft: cleanupContext(draft), ...(chat ? { chat } : {}) } }
      : {}),
  });
}

/** The computer the person is at, or this browser when it runs none. */
function deviceName(): string | undefined {
  const here = appAtomRegistry.get(localEnvironmentIdAtom);
  if (!here) return undefined;
  return appAtomRegistry.get(environmentPresentations.presentationAtom(here))?.entry.target.label;
}

const draftOf = (target: ThreadTarget): ComposerThreadTarget =>
  (target.draftId && resolveLiveComposerDraftTarget(target.draftId as DraftId)) ||
  jocaChatAfterMove(target, readThreadShell(target));

/** Sending empties the draft some time later; what was typed meanwhile goes back after that. */
function keepAfterSend(target: ThreadTarget, text: string): void {
  const release = hold(target, text);
  const putBack = () => {
    unsubscribe();
    clearTimeout(timer);
    insertAtEnd(target, text);
    release();
  };
  const isSent = () => (readComposerDraftPrompt(draftOf(target)) ?? "") === "";
  const unsubscribe = useComposerDraftStore.subscribe(() => {
    if (isSent()) putBack();
  });
  const timer = setTimeout(putBack, SEND_CLEARS_MS);
  if (isSent()) putBack();
}

function insertAtEnd(target: ThreadTarget, text: string): void {
  const place = draftOf(target);
  const before = readComposerDraftPrompt(place) ?? "";
  const end = { start: before.length, end: before.length };
  const draft = { ownerKey: "", text: before, selection: end };
  const result = resolveTranscriptCommit(draft, draft, text, "auto");
  if (result.kind === "commit") useComposerDraftStore.getState().setPrompt(place, result.text);
}

/** What was typed before the audio goes back above whatever is in the composer now. */
function insertAtStart(target: ThreadTarget, text: string): void {
  const place = draftOf(target);
  const now = readComposerDraftPrompt(place) ?? "";
  useComposerDraftStore.getState().setPrompt(place, now.trim() ? `${text}\n${now}` : text);
}

function hold(target: ThreadTarget, text: string): () => void {
  const release = holdText({ target, text });
  return () => {
    flushComposerDrafts();
    release();
  };
}

async function insertDraft(
  target: JocaAudioTarget,
  text: string,
  jobId: string,
  typed: boolean,
): Promise<void> {
  if (target.kind !== "thread") return;
  const recording = editors.get(jobId);
  editors.delete(jobId);
  if (typed) {
    insertAtStart(target, text);
    flushComposerDrafts();
    return;
  }
  if (recording) {
    const { editor, submit } = recording;
    const { signal } = new AbortController();
    if (submit) await editor.waitForSubmission?.(signal);
    await editor.waitForDraft?.(signal);
    const current = editor.acceptsDraft() ? editor.readDraft() : null;
    if (current) {
      const { ownerKey } = editor;
      const typed = submit && recording.sent ? typedSince(recording.sent.text, current.text) : null;
      const base = typed && recording.sent ? recording.sent : current;
      const result = resolveTranscriptCommit(
        { ownerKey, ...recording.draft },
        { ownerKey, ...base },
        text,
        recording.options.speechLanguage,
      );
      if (result.kind !== "commit") return;
      editor.commitDraft(result.text, result.selection);
      submit?.(result.text);
      if (typed) keepAfterSend(target, typed);
      flushComposerDrafts();
      return;
    }
  }
  insertAtEnd(target, text);
  flushComposerDrafts();
}

const draftHas = async (
  target: JocaAudioTarget,
  text: string,
  typed: boolean,
): Promise<boolean> => {
  if (target.kind !== "thread") return false;
  const now = readComposerDraftPrompt(draftOf(target)) ?? "";
  return typed ? jocaAudioAlreadyBack(now, text) : now.includes(text.trim());
};

export function startJocaAudio(): () => void {
  if (typeof indexedDB === "undefined") return () => {};
  const [started, stop] = startJocaAudioQueue({
    registry: appAtomRegistry,
    atoms,
    presentationsAtom: environmentPresentations.presentationsAtom,
    storage: jocaAudioStorage,
    own: ownJocaAudio,
    pickMachine: () => {
      const here = appAtomRegistry.get(localEnvironmentIdAtom);
      return jocaAudioQueueAt(here) ? here : null;
    },
    insertDraft,
    draftHas,
    keepAside: (audio) =>
      keepAside(
        audio,
        (audio.target.kind === "thread" && readThreadShell(audio.target)?.title) || null,
      ),
    newId: randomUUID,
    now: Date.now,
    report: (message, error) => console.warn(`[joca] ${message}`, error),
  });
  queue = started;
  jocaAudioDoor.current = {
    opensTo: (machineId, target) =>
      jocaAudioQueueAt(machineId) &&
      (target?.kind !== "thread" || canTakeFromQueue(target.environmentId)),
    add: queueJocaAudio,
    hold,
    holdsFor: (draftId) =>
      started
        .getSnapshot()
        .some(({ target }) => target.kind === "thread" && target.draftId === draftId),
    countFor: (environmentId, threadId) =>
      jocaAudiosOfChat(started.getSnapshot(), environmentId, threadId).length,
    chatDeleted: (environmentId, threadId) =>
      void started
        .chatDeleted(environmentId, threadId)
        .catch((error: unknown) =>
          console.warn("[joca] the audios of a deleted chat are still here", error),
        ),
  };
  for (const listener of waiting) started.subscribe(listener);
  const warn = (error: unknown) =>
    console.warn("[joca] what the last page left behind is still waiting", error);
  void returnHeldTexts(({ target, text }) => {
    if (jocaAudioAlreadyBack(readComposerDraftPrompt(draftOf(target)) ?? "", text)) return;
    insertAtStart(target, text);
    flushComposerDrafts();
  }).catch(warn);
  void recoverRecordings().catch(warn);
  const stopOwnMachine = transcribeOnThisComputer();
  return () => {
    stopOwnMachine();
    stop();
    queue = null;
    jocaAudioDoor.current = null;
  };
}

const waiting = new Set<() => void>();
const NONE: ReadonlyArray<JocaPendingAudio> = [];

export function subscribeJocaAudios(listener: () => void): () => void {
  waiting.add(listener);
  const unsubscribe = queue?.subscribe(listener);
  return () => {
    waiting.delete(listener);
    unsubscribe?.();
  };
}
export const readJocaAudios = () => queue?.getSnapshot() ?? NONE;
export const jocaAudioWasReminded = (jobId: string) => void queue?.reminded(jobId);
/** Whether its text is sent from the composer, which only happens while the app stays open. */
export const jocaAudioSendsFromDraft = (jobId: string) => Boolean(editors.get(jobId)?.submit);
export const readJocaAudio = (jobId: string) => queue?.audio(jobId) ?? Promise.resolve(null);
export async function chooseJocaAudio(
  jobId: string,
  choice: JocaPendingAudio["choices"][number],
): Promise<boolean> {
  const done = (await queue?.choose(jobId, choice)) ?? false;
  if (done && choice === "cancel") editors.delete(jobId);
  return done;
}
