/** This phone's audio queue: what the microphone hands over, and where each text ends up. */
import { knownServerClock } from "@t3tools/client-runtime/clock";
import { translatorMode } from "@t3tools/client-runtime/state/joca-compositor";
import { personSync } from "../definicoes/pessoa";
import {
  jocaAudiosForgotten,
  jocaAudiosOfChat,
  type JocaAudioQueue,
  type JocaAudioUnsaved,
  type JocaPendingAudio,
} from "@t3tools/client-runtime/state/joca-audio";
import {
  createJocaAudioAtoms,
  jocaChatAfterMove,
  startJocaAudioQueue,
} from "@t3tools/client-runtime/state/joca-audio-link";
import {
  jocaAudioForgottenHint,
  jocaAudioForgottenLabel,
} from "@t3tools/client-runtime/state/joca-audio-labels";
import {
  jocaAudioAlreadyBack,
  jocaAudioWritten,
  typedSince,
} from "@t3tools/client-runtime/state/joca-audio-written";
import { resolveTranscriptCommit } from "@t3tools/client-runtime/voice-input";
import {
  DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS,
  type EnvironmentId,
  type JocaAudioTarget,
  type ThreadId,
} from "@t3tools/contracts";
import { StackActions } from "@react-navigation/native";
import * as Device from "expo-device";
import { File } from "expo-file-system";
import { getMessages, msg } from "gt-react-native";
import { AppState, Platform } from "react-native";

import * as Dialog from "../../components/ui/Dialog";
import { connectionAtomRuntime } from "../../connection/runtime";
import { decodeRecording } from "../../features/voice-input/voiceDestination";
import { voiceInputAtom } from "../../features/voice-input/VoiceInputProvider";
import type { QueuedVoiceRecording } from "../../features/voice-input/voiceInputSession";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { rootNavigationRef } from "../../lib/rootNavigation";
import { uuidv4 } from "../../lib/uuid";
import { appAtomRegistry } from "../../state/atom-registry";
import { readThreadShell } from "../../state/entities";
import { environmentPresentations } from "../../state/presentation";
import {
  composerDraftsAtom,
  flushComposerDrafts,
  getComposerDraftSnapshot,
  rememberComposerDraftSelection,
  setComposerDraftText,
  waitForComposerContextImport,
} from "../../state/use-composer-drafts";
import { jocaAudioStorage } from "./armazenamento";
import { machinesReadM4a, pickMachine } from "./maquina";
import { moduloEnvio } from "./moduloEnvio";
import { setJocaAudioSender } from "./tarefaDeEnvio";
import { heldTexts, holdText } from "./textoGuardado";

type ThreadTarget = Extract<JocaAudioTarget, { readonly kind: "thread" }>;

const atoms = createJocaAudioAtoms(
  connectionAtomRuntime,
  environmentPresentations.presentationsAtom,
);
/** How long the app stays open in the background for a machine that does not answer. */
const BACKGROUND_WAIT_S = 60;

let queue: JocaAudioQueue | null = null;
/** Where each recording started in its editor. After a restart its text goes to the draft's end. */
const editors = new Map<string, QueuedVoiceRecording>();

/** A send that has not emptied the draft by then was held back or failed. */
const SEND_CLEARS_MS = 10_000;

async function readRecording(uri: string) {
  const file = () => new File(uri).bytes();
  if (machinesReadM4a()) return { audio: await file(), encoding: "m4a" as const };
  const pcm = await decodeRecording(uri).catch(() => null);
  if (pcm?.length && pcm.length % 2 === 0) return { audio: pcm, encoding: "pcm16" as const };
  // What this phone can't decode is still kept: the machine may read the file itself.
  return { audio: await file(), encoding: "m4a" as const };
}

/** Resolves once this phone tried to store it, so the microphone can take the next one. */
export async function queueJocaAudio(
  target: ThreadTarget,
  recording: QueuedVoiceRecording,
): Promise<JocaAudioUnsaved | undefined> {
  if (!queue) throw new Error("The audio queue is not running.");
  const { audio, encoding } = await readRecording(recording.uri);
  if (recording.signal.aborted) return;
  const jobId = uuidv4();
  const { direct, draft, sent } = recording;
  const written = direct && sent ? jocaAudioWritten(draft, sent, "auto") : undefined;
  if (!direct) editors.set(jobId, recording);
  const saidAt = knownServerClock(target.environmentId, recording.startedAt);
  return queue.add({
    machineId: null,
    audio,
    recording: {
      jobId,
      target,
      sequence: recording.startedAt,
      source: "dictation",
      translatorMode: translatorMode(target, personSync.settings().jocaTranslatorMode),
      intent: direct ? "send" : "draft",
      assetRef: `audio:${jobId}`,
      encoding,
      byteLength: audio.byteLength,
      options: DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS,
      cleanup: null,
      ...direct,
      ...(written ? { written } : {}),
      device: Device.modelName?.trim() || (Platform.OS === "ios" ? "iPhone" : "Android"),
      ...(saidAt === undefined ? {} : { saidAt }),
    },
  });
}

/**
 * A sentence of the voice conversation that no machine wrote out: kept here, and its text goes to
 * the chat's message box once one can.
 */
export async function queueJocaPcm(
  target: ThreadTarget,
  pcm: Uint8Array,
  saidAtMs: number,
  /** Given by who may take it back with `chooseJocaAudio(jobId, "cancel")`. */
  jobId: string = uuidv4(),
): Promise<JocaAudioUnsaved | undefined> {
  if (!queue) throw new Error("The audio queue is not running.");
  const saidAt = knownServerClock(target.environmentId, saidAtMs);
  return queue.add({
    machineId: null,
    audio: pcm,
    recording: {
      jobId,
      target,
      sequence: saidAtMs,
      source: "dictation",
      translatorMode: translatorMode(target, personSync.settings().jocaTranslatorMode),
      intent: "draft",
      assetRef: `audio:${jobId}`,
      encoding: "pcm16",
      byteLength: pcm.byteLength,
      options: DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS,
      cleanup: null,
      device: Device.modelName?.trim() || (Platform.OS === "ios" ? "iPhone" : "Android"),
      ...(saidAt === undefined ? {} : { saidAt }),
    },
  });
}

async function draftKeyOf(target: ThreadTarget): Promise<string> {
  const { draftId } = target;
  // Loads the stored drafts first, or this text would replace the one it belongs beside.
  await flushComposerDrafts();
  // A new task that was sent meanwhile became the chat with this same id.
  if (draftId && appAtomRegistry.get(composerDraftsAtom)[draftId]) return draftId;
  const { environmentId, threadId } = jocaChatAfterMove(target, readThreadShell(target));
  return scopedThreadKey(environmentId, threadId);
}

function insertAtEnd(key: string, text: string): void {
  const before = getComposerDraftSnapshot(key).text;
  const end = { start: before.length, end: before.length };
  const draft = { ownerKey: key, text: before, selection: end };
  const result = resolveTranscriptCommit(draft, draft, text, "auto");
  if (result.kind !== "commit") return;
  setComposerDraftText(key, result.text);
  rememberComposerDraftSelection(key, result.text, result.selection);
}

/** What was typed before the audio goes back above whatever is in the composer now. */
function insertAtStart(key: string, text: string): void {
  const now = getComposerDraftSnapshot(key).text;
  const value = now.trim() ? `${text}\n${now}` : text;
  setComposerDraftText(key, value);
  rememberComposerDraftSelection(key, value, { start: value.length, end: value.length });
}

/** Remembers what a send takes out of the composer until the result is called. */
export function holdJocaText(target: JocaAudioTarget, text: string): () => void {
  const release = holdText({ target, text });
  return () => void flushComposerDrafts().then(release);
}

async function returnHeldTexts(): Promise<void> {
  for (const { target, text, release } of heldTexts()) {
    if (target.kind === "thread") {
      const key = await draftKeyOf(target);
      if (!jocaAudioAlreadyBack(getComposerDraftSnapshot(key).text, text)) insertAtStart(key, text);
    }
    await flushComposerDrafts();
    release();
  }
}

/** Sending empties the draft some time later; what was typed meanwhile goes back after that. */
function keepAfterSend(target: ThreadTarget, key: string, text: string): void {
  const release = holdJocaText(target, text);
  const putBack = () => {
    unsubscribe();
    clearTimeout(timer);
    insertAtEnd(key, text);
    release();
  };
  const unsubscribe = appAtomRegistry.subscribe(composerDraftsAtom, () => {
    if (getComposerDraftSnapshot(key).text === "") putBack();
  });
  const timer = setTimeout(putBack, SEND_CLEARS_MS);
}

const draftHas = async (
  target: JocaAudioTarget,
  text: string,
  typed: boolean,
): Promise<boolean> => {
  if (target.kind !== "thread") return false;
  const now = getComposerDraftSnapshot(await draftKeyOf(target)).text;
  return typed ? jocaAudioAlreadyBack(now, text) : now.includes(text.trim());
};

async function insertDraft(
  target: JocaAudioTarget,
  text: string,
  jobId: string,
  typed: boolean,
): Promise<void> {
  if (target.kind !== "thread") return;
  const key = await draftKeyOf(target);
  await waitForComposerContextImport(key, new AbortController().signal);
  const recording = editors.get(jobId);
  editors.delete(jobId);
  if (typed) {
    insertAtStart(key, text);
    await flushComposerDrafts();
    return;
  }
  const { session } = appAtomRegistry.get(voiceInputAtom);
  // A draft the user left never sends on its own; its text waits there.
  const sends = Boolean(recording?.submit) && session.getSnapshot().focusedOwners.has(key);
  const typedLater =
    sends && recording?.sent
      ? typedSince(recording.sent.text, getComposerDraftSnapshot(key).text)
      : null;
  if (typedLater && recording?.sent) setComposerDraftText(key, recording.sent.text);
  if (recording?.target.ownerKey === key && session.commitQueued(recording, text)) {
    if (sends) recording.submit?.();
    if (typedLater) keepAfterSend(target, key, typedLater);
  } else {
    if (typedLater) insertAtEnd(key, typedLater);
    insertAtEnd(key, text);
  }
  await flushComposerDrafts();
}

/** Says once that an audio never reached its chat. It is never deleted by itself. */
async function tellForgotten(started: JocaAudioQueue): Promise<void> {
  const found = jocaAudiosForgotten(started.getSnapshot());
  if (!found || AppState.currentState !== "active" || !rootNavigationRef.isReady()) return;
  const { environmentId, threadId, jobIds } = found;
  await Promise.all(jobIds.map((jobId) => started.reminded(jobId)));
  const m = await getMessages();
  void Dialog.confirm({
    title: m(jocaAudioForgottenLabel),
    message: m(jocaAudioForgottenHint),
    confirmText: m(msg("Open chat")),
    onConfirm: () =>
      rootNavigationRef.dispatch(StackActions.push("Thread", { environmentId, threadId })),
  });
}

const isUnsent = ({ status }: JocaPendingAudio) => status === "unsent" || status === "sending";

async function sendInBackground(started: JocaAudioQueue): Promise<void> {
  await started.check();
  for (let idle = 0; idle < BACKGROUND_WAIT_S; idle += 1) {
    const unsent = started.getSnapshot().filter(isUnsent);
    if (unsent.length === 0) break;
    if (unsent.some(({ status }) => status === "sending")) idle = 0;
    await new Promise<void>((resolve) => setTimeout(resolve, 1_000));
  }
  moduloEnvio?.porEnviar(started.getSnapshot().some(isUnsent));
}

export function startJocaAudio(): () => void {
  const [started, stop] = startJocaAudioQueue({
    registry: appAtomRegistry,
    atoms,
    presentationsAtom: environmentPresentations.presentationsAtom,
    storage: jocaAudioStorage,
    own: async () => true,
    pickMachine: () => pickMachine(appAtomRegistry.get(atoms.machinesAtom)),
    insertDraft,
    draftHas,
    newId: uuidv4,
    now: Date.now,
    report: (message, error) => console.warn(`[joca] ${message}`, error),
  });
  queue = started;
  void returnHeldTexts().catch((error: unknown) =>
    console.warn("[joca] what was typed before the app closed is still held", error),
  );
  let hadUnsent = false;
  const unsubscribe = started.subscribe(() => {
    const hasUnsent = started.getSnapshot().some(isUnsent);
    if (hasUnsent !== hadUnsent) moduloEnvio?.porEnviar(hasUnsent);
    hadUnsent = hasUnsent;
    void tellForgotten(started);
  });
  for (const listener of waiting) started.subscribe(listener);
  setJocaAudioSender(() => sendInBackground(started));
  return () => {
    unsubscribe();
    stop();
    queue = null;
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
/** Whether its text is sent from the composer, which only happens while the app stays open. */
export const jocaAudioSendsFromDraft = (jobId: string) => Boolean(editors.get(jobId)?.submit);
/** How many recordings of a chat are not in it yet. */
export const countJocaAudios = (environmentId: EnvironmentId, threadId: ThreadId) =>
  jocaAudiosOfChat(readJocaAudios(), environmentId, threadId).length;
export const jocaChatDeleted = (environmentId: EnvironmentId, threadId: ThreadId) =>
  void queue
    ?.chatDeleted(environmentId, threadId)
    .catch((error: unknown) =>
      console.warn("[joca] the audios of a deleted chat are still here", error),
    );
export const readJocaAudio = (jobId: string) => queue?.audio(jobId) ?? Promise.resolve(null);
export async function chooseJocaAudio(
  jobId: string,
  choice: JocaPendingAudio["choices"][number],
): Promise<boolean> {
  const done = (await queue?.choose(jobId, choice)) ?? false;
  if (done && choice === "cancel") editors.delete(jobId);
  return done;
}
