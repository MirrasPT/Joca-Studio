import { createJocaAudioAtoms } from "@t3tools/client-runtime/state/joca-audio-link";
import { runAtomCommand, type AtomCommand } from "@t3tools/client-runtime/state/runtime";
import { postProcessEnvironmentTranscript } from "@t3tools/client-runtime/voice-input";
import {
  DEFAULT_SPEECH_POST_PROCESSING_PROMPT,
  JOCA_AUDIO_CHUNK_BYTES,
  type ClientSettings,
  type EnvironmentId,
  type JocaAudioRecording,
  type JocaVoiceFocus,
  type JocaVoiceResult,
  type JocaSpeechCleanupChatContext,
  type SpeechPostProcessingOptions,
  type SpeechTranscriptionOptions,
} from "@t3tools/contracts";
import { jocaAudioTranscriptionLimitMs } from "@t3tools/shared/jocaAudio";
import { encodeSpeechPcm16, resolveSpeechVocabulary } from "@t3tools/shared/speech";
import * as Base64 from "effect/encoding/Base64";
import * as Schema from "effect/Schema";
import { connectionAtomRuntime } from "../../connection/runtime";
import { readLocalStorageValue, writeLocalStorageValue } from "../../hooks/useLocalStorage";
import { getClientSettings } from "../../hooks/useSettings";
import { randomUUID } from "../../lib/utils";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { readAudioChoice, readCleanupGrant } from "../../speech/voiceConsent";
import type { QueuedVoiceRecording } from "../../speech/voiceInputSession";
import { runEnvironmentSpeech } from "../../speech/runEnvironmentSpeech";
import { environmentPresentations } from "../../state/presentation";
import { localEnvironmentIdAtom } from "../../state/primaryEnvironment";
import { readPreparedConnection } from "../../state/session";
import { personSync } from "../definicoes/pessoa";
import {
  changeEntry,
  type Entry,
  isStored,
  joinPieces,
  readEntry,
  readSound,
  saveHistory,
} from "./historico";
import type { VoiceBridge } from "./ponte";

const queue = createJocaAudioAtoms(
  connectionAtomRuntime,
  environmentPresentations.presentationsAtom,
);
const local = () => appAtomRegistry.get(localEnvironmentIdAtom);
/** Transcribes from the history: this computer, or the machine chosen for dictation without one. */
export function historyMachine(): EnvironmentId | null {
  const here = local();
  if (here) return here;
  const choice = readAudioChoice();
  return choice && choice !== "off" && choice.destination.kind === "environment"
    ? choice.destination.environmentId
    : null;
}
export const canClean = (grant: string | null) =>
  grant !== null && grant === readCleanupGrant() && personSync.settings().jocaCleanupEnabled;

export function cleanupFor(app: string, settings: ClientSettings): SpeechPostProcessingOptions {
  const { speechCustomWords } = resolveSpeechVocabulary({
    personal: settings.speechCustomWords,
    project: [],
  });
  const prompt = settings.speechPostProcessingPrompt;
  const style = Object.entries(settings.jocaVoiceStyles).find(
    ([name]) => name.toLowerCase() === app.toLowerCase(),
  )?.[1];
  const base =
    prompt.mode === "custom" && prompt.customInstructions.trim()
      ? prompt.customInstructions
      : DEFAULT_SPEECH_POST_PROCESSING_PROMPT;
  return {
    speechCustomWords,
    speechCorrectionWord: settings.speechCorrectionWord,
    speechPostProcessingPrompt: style
      ? { mode: "custom", customInstructions: (base + "\n" + style).slice(0, 10000) }
      : prompt,
  };
}

/** Cleans again; a recording that never became text is transcribed first. */
export async function repeatCleanup(entry: Entry) {
  const id = historyMachine();
  if (id && !entry.original) return transcribeAgain(id, entry);
  const connection = id && readPreparedConnection(id);
  const grant = readCleanupGrant();
  if (!connection || !canClean(grant)) throw new Error("unavailable");
  const result = await runEnvironmentSpeech(
    postProcessEnvironmentTranscript(
      connection,
      entry.original,
      { text: "", selection: { start: 0, end: 0 } },
      cleanupFor(entry.app, getClientSettings()),
      () => canClean(grant),
    ),
  );
  if (canClean(grant)) await changeEntry(entry.id, { text: result.text });
}

async function request<I, A, E>(
  environmentId: EnvironmentId,
  command: AtomCommand<{ environmentId: EnvironmentId; input: I }, A, E>,
  input: I,
) {
  if (environmentId !== historyMachine()) throw new Error("offline");
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const reply = await Promise.race([
      runAtomCommand(appAtomRegistry, command, { environmentId, input }, { reportFailure: false }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("timeout")), 60000);
      }),
    ]);
    if (reply._tag !== "Success") throw new Error("unavailable");
    return reply.value;
  } finally {
    clearTimeout(timer);
  }
}

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

interface Upload {
  machine: EnvironmentId;
  id: string;
  app: string;
  focusToken: string;
  startedAt: number;
  options: SpeechTranscriptionOptions;
  image: JocaSpeechCleanupChatContext | undefined;
  grant: string | null;
}

async function submit(upload: Upload, audio: Uint8Array) {
  const { machine, id: jobId, grant, image: chat } = upload;
  const cleanup = canClean(grant) ? cleanupFor(upload.app, getClientSettings()) : null;
  const item: JocaAudioRecording = {
    jobId,
    sequence: upload.startedAt,
    source: "external",
    intent: "paste",
    target: { kind: "external", deviceId: machine, focusToken: upload.focusToken },
    encoding: "pcm16",
    byteLength: audio.length,
    assetRef: "audio:" + jobId,
    options: { ...upload.options, speechTranslateToEnglish: false },
    cleanup,
  };
  for (let offset = 0; offset < audio.length; offset += JOCA_AUDIO_CHUNK_BYTES) {
    const end = offset + JOCA_AUDIO_CHUNK_BYTES;
    if (cleanup && !canClean(grant)) throw new Error("revoked");
    const input = {
      ...item,
      offset,
      data: Base64.encode(audio.subarray(offset, end)),
      ...(end >= audio.length && chat && cleanup ? { context: { chat } } : {}),
    };
    // The machine ignores a chunk it already has, so one lost reply is safe to repeat.
    await request(machine, queue.enqueue, input).catch(async () => {
      await pause(2000);
      await request(machine, queue.enqueue, input);
    });
  }
}

/**
 * Waits for the text. The machine ends every job itself, after a wait of any length in its queue, so
 * this only gives up when it stops answering or goes past its own limit. Null when it has no job.
 */
async function result(machine: EnvironmentId, jobId: string) {
  let answered = performance.now();
  let started: number | undefined;
  for (;;) {
    const job = await request(machine, queue.get, { jobId }).catch(() => undefined);
    const now = performance.now();
    if (job !== undefined) {
      answered = now;
      if (!job || job.state === "cancelled" || job.state === "delivered") return null;
      if (job.state === "failed" || job.state === "ready") return job;
      if (job.state === "transcribing") {
        started ??= now;
        if (now - started > jocaAudioTranscriptionLimitMs(job.byteLength) + 60_000)
          throw new Error("timeout");
      }
    } else if (now - answered > 3 * 60_000) throw new Error("offline");
    await pause(750);
  }
}

/** False while what the machine knows is only in memory here, so the machine must keep it. */
async function finish(machine: EnvironmentId, jobId: string, entry: string) {
  if (!(await isStored(entry))) return false;
  await discard(machine, jobId);
  close(jobId);
  return true;
}

/** Makes the machine forget the audio and the words. */
async function discard(machine: EnvironmentId, jobId: string) {
  const job = await request(machine, queue.get, { jobId });
  if (job && job.state !== "cancelled" && job.state !== "delivered")
    await request(machine, queue.action, {
      jobId,
      action: "cancel",
      expectedRevision: job.revision,
    });
}

const OpenJobs = Schema.Array(
  Schema.Struct({
    id: Schema.String,
    entry: Schema.String,
    /** The recording is in the history, so an entry that is missing was deleted by the person. */
    saved: Schema.Boolean,
  }),
);
type OpenJob = (typeof OpenJobs.Type)[number];
const OPEN_KEY = "joca:external-dictation-open:v2";
const readOpen = () => readLocalStorageValue(OPEN_KEY, [], OpenJobs);
const withoutOpen = (id: string) => readOpen().filter((other) => other.id !== id);
/** Ids only. What did not get to its end is finished later, or on the next start. */
const remember = (job: OpenJob) =>
  writeLocalStorageValue(OPEN_KEY, [...withoutOpen(job.id), job], [], OpenJobs);
const close = (id: string) => writeLocalStorageValue(OPEN_KEY, withoutOpen(id), [], OpenJobs);

/** What this page is already taking care of. */
const busy = new Set<string>();

async function transcribeAgain(machine: EnvironmentId, entry: Entry) {
  const audio = await readSound(entry.id);
  if (!audio) throw new Error("missing");
  const id = randomUUID();
  busy.add(id);
  try {
    remember({ id, entry: entry.id, saved: await isStored(entry.id) });
    const { app, options } = entry;
    await submit(
      {
        machine,
        id,
        app,
        focusToken: id,
        startedAt: Date.now(),
        options,
        image: undefined,
        grant: readCleanupGrant(),
      },
      audio,
    );
    const job = await result(machine, id);
    if (job?.original)
      await changeEntry(entry.id, {
        original: job.original,
        text: job.cleaned ?? job.original,
        silent: false,
      });
    else if (job?.errorCode === "no-speech") await changeEntry(entry.id, { silent: true });
    await finish(machine, id, entry.id);
    if (!job?.original) throw new Error("transcription");
  } finally {
    busy.delete(id);
  }
}

/** The recording as the machine has it, for one this computer could not save. */
async function download(machine: EnvironmentId, jobId: string) {
  const parts: Uint8Array[] = [];
  for (let offset: number | null = 0; offset !== null;) {
    const part: { data: string; next: number | null } = await request(machine, queue.read, {
      jobId,
      offset,
    });
    parts.push(Uint8Array.from(atob(part.data), (char) => char.charCodeAt(0)));
    offset = part.next;
  }
  return new Uint8Array(await new Blob(parts as BlobPart[]).arrayBuffer());
}

/** True when words that nobody had yet are now in the history. */
async function resume(machine: EnvironmentId, { id, entry: entryId, saved }: OpenJob) {
  const entry = await readEntry(entryId);
  const wanted = entry && !entry.text && !entry.silent;
  if (entry ? !wanted : saved) {
    await finish(machine, id, entryId);
    return false;
  }
  const known = await request(machine, queue.get, { jobId: id });
  if (entry && (!known || known.state === "uploading" || known.state === "cancelled")) {
    // It never arrived whole, and the options it went with may have changed since.
    await discard(machine, id);
    close(id);
    await transcribeAgain(machine, entry);
    return true;
  }
  const job = await result(machine, id);
  const original = job?.original ?? "";
  const change = {
    original,
    text: job?.cleaned ?? original,
    silent: job?.errorCode === "no-speech",
  };
  if (entry) await changeEntry(entryId, change);
  else if (job) {
    const audio = await download(machine, id);
    const time = job.sequence;
    const options = { ...getClientSettings(), speechTranslateToEnglish: false };
    const {
      speechLanguage,
      speechTranslateToEnglish,
      speechRemoveFillerWords,
      speechSilenceFiltering,
    } = options;
    const { speechCustomWords } = resolveSpeechVocabulary({
      personal: options.speechCustomWords,
      project: [],
    });
    const found: Entry = {
      ...change,
      id: entryId,
      app: "",
      time,
      outcome: "blocked",
      bytes: audio.length,
      options: {
        speechLanguage,
        speechTranslateToEnglish,
        speechCustomWords,
        speechRemoveFillerWords,
        speechSilenceFiltering,
      },
    };
    await saveHistory(found, audio);
  }
  return (await finish(machine, id, entryId)) && original !== "";
}

/** A job that fails each time is left for the person, who has it in the history. */
const TRIES = 5;
const tries = new Map<string, number>();
/** Finishes what a reload, a crash or a silent machine cut short. Nobody is at that box any more. */
export async function recover(stopped: () => boolean): Promise<number> {
  for (const entry of await joinPieces(false).catch(() => []))
    remember({ id: entry.id, entry: entry.id, saved: true });
  const left = readOpen().filter(({ id }) => !busy.has(id));
  while (left.length && !local()) {
    if (stopped()) return 0;
    await pause(2000);
  }
  // Each on its own: the machine takes them in order, and one that is stuck holds nobody.
  const done = await Promise.all(
    left.map(async (job) => {
      const machine = local();
      const count = tries.get(job.entry) ?? 0;
      if (!machine || stopped() || busy.has(job.id) || count >= TRIES) return false;
      busy.add(job.id);
      return resume(machine, job)
        .catch(async () => {
          // A machine that is off says nothing about the job.
          const answers = await request(machine, queue.get, { jobId: job.id }).then(
            () => true,
            () => false,
          );
          if (answers) tries.set(job.entry, count + 1);
          return false;
        })
        .finally(() => busy.delete(job.id));
    }),
  );
  return done.filter(Boolean).length;
}

interface Job {
  machine: EnvironmentId;
  /** Also the entry in the history, where its pieces already are. */
  id: string;
  target: JocaVoiceFocus;
  recording: QueuedVoiceRecording;
  image: Promise<JocaSpeechCleanupChatContext | undefined>;
  grant: string | null;
  bridge: VoiceBridge;
  report: (
    outcome: JocaVoiceResult,
    warning?: "history" | "cleanup" | "receipt" | "silence" | "unsure" | "unrestored",
  ) => void;
}

// Preparation can overlap. Only delivery waits for earlier dictations from this keyboard.
let deliveries = Promise.resolve();
export function enqueue(job: Job) {
  const { machine, id: jobId, bridge, target, recording, grant } = job;
  const { app, focusToken } = target;
  const { startedAt, options } = recording;
  const audio = encodeSpeechPcm16(recording.samples);
  const entry: Entry = {
    id: jobId,
    app,
    time: startedAt,
    text: "",
    original: "",
    outcome: "blocked",
    options,
    bytes: audio.length,
  };
  busy.add(jobId);
  remember({ id: jobId, entry: jobId, saved: false });
  // Kept before it is text, so a failure or a closed app does not lose what was said.
  const kept = saveHistory(entry, audio).then((saved) => {
    if (saved) remember({ id: jobId, entry: jobId, saved });
    return saved;
  });
  const ready = job.image
    .then((image) =>
      submit({ machine, id: jobId, app, focusToken, startedAt, options, image, grant }, audio),
    )
    .then(() => result(machine, jobId))
    // The machine did not answer to the end: the job stays open and is tried again later.
    .catch(() => undefined);
  deliveries = deliveries.then(async () => {
    const [details, saved] = await Promise.all([ready, kept]);
    const text = details?.cleaned ?? details?.original;
    const silent = details?.errorCode === "no-speech";
    let outcome: JocaVoiceResult = "blocked";
    let warning: Parameters<Job["report"]>[1] = silent ? "silence" : undefined;
    const change = (next: Partial<Entry>) =>
      changeEntry(jobId, next).catch(() => {
        warning ??= "history";
      });
    try {
      if (!saved) warning ??= "history";
      if (details?.state === "ready" && text) {
        // First, because on a locked screen the delivery waits for the person to come back.
        await change({ text, original: details.original ?? text });
        const delivered = await bridge
          .deliver({ jobId, focusToken, text })
          .catch(() => "blocked" as const);
        outcome =
          delivered === "unsure" ? "copied" : delivered === "unrestored" ? "pasted" : delivered;
        if (details.errorCode === "cleanup") warning = "cleanup";
        if (delivered === "unsure" || delivered === "unrestored") warning = delivered;
        await change({ outcome });
      } else if (silent) await change({ silent });
      if (details && outcome !== "blocked")
        await request(machine, queue.action, {
          jobId,
          expectedRevision: details.revision,
          action: "send",
          receiptId: jobId,
          outcome,
        });
      // Words nobody has yet leave the machine only once they are in the history.
      else if (details !== undefined && saved) await discard(machine, jobId);
      else return;
      close(jobId);
    } catch {
      warning ??= "receipt";
    } finally {
      busy.delete(jobId);
      void bridge.release(focusToken).catch(() => undefined);
      job.report(outcome, warning);
    }
  });
}
