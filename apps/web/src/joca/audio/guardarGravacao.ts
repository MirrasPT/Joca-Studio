/** Dictation that lost its editor or its machine goes to the dictation history, never to the bin. */
import type { JocaAudioAside } from "@t3tools/client-runtime/state/joca-audio";
import {
  DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS,
  type SpeechTranscriptionOptions,
} from "@t3tools/contracts";
import { encodeSpeechPcm16 } from "@t3tools/shared/speech";
import { getMessages, msg } from "gt-react";

import { toastManager } from "../../components/ui/toast";
import { randomUUID } from "../../lib/utils";
import { type Entry, joinPieces, keepPieces, removeEntry, saveHistory } from "../vozFora/historico";

const place = msg("Find it in Settings → Voice, under Dictation history.");

async function tell(title: string, description: string = place) {
  const m = await getMessages();
  toastManager.add({
    type: "warning",
    title: m(title),
    description: m(description),
    timeout: 0,
  });
}

const undelivered = (
  entry: Pick<Entry, "id" | "time" | "options" | "bytes"> & { app: string | null },
): Entry => ({
  ...entry,
  app: entry.app ?? "Joca Studio",
  original: "",
  text: "",
  outcome: "blocked",
  inApp: true,
});

/** Saves a dictation while it is made. Whatever ends the page, the next one finds it. */
export function backUpRecording(chat: string | null) {
  const id = randomUUID();
  const { add, end } = keepPieces(id, { name: chat ?? "Joca Studio" });
  return {
    id,
    add,
    end,
    /** The words are somewhere else now, or the person cancelled them. */
    forget: () => {
      end();
      void removeEntry(id).catch(() => undefined);
    },
  };
}
export type RecordingBackup = ReturnType<typeof backUpRecording>;

export async function keepRecording(
  pieces: ReadonlyArray<Float32Array>,
  options: SpeechTranscriptionOptions,
  app: string | null,
  backup: RecordingBackup | null,
): Promise<void> {
  const samples = new Float32Array(pieces.reduce((length, piece) => length + piece.length, 0));
  let end = 0;
  for (const piece of pieces) {
    samples.set(piece, end);
    end += piece.length;
  }
  const audio = encodeSpeechPcm16(samples);
  const id = backup?.id ?? randomUUID();
  const stored = await saveHistory(
    undelivered({ id, time: Date.now(), app, options, bytes: audio.length }),
    audio,
  );
  // Only now: until it is whole in the history, the pieces are the copy that survives.
  backup?.end();
  await tell(
    msg("Your dictation was cut short, but the recording was kept."),
    stored
      ? place
      : msg(
          "Find it in Settings → Voice, under Dictation history. This device could not store it, so it is lost when the app closes.",
        ),
  );
}

/** The history plays and transcribes raw audio; phones send theirs compressed. */
async function toPcm16({ bytes, encoding }: JocaAudioAside): Promise<Uint8Array | null> {
  if (encoding === "pcm16") return bytes;
  const copy = new Uint8Array(bytes).buffer;
  if (encoding !== "m4a") return encodeSpeechPcm16(new Float32Array(copy));
  const decoded = await new OfflineAudioContext(1, 1, 16_000)
    .decodeAudioData(copy)
    .catch(() => null);
  return decoded && encodeSpeechPcm16(decoded.getChannelData(0));
}

/** Takes a recording that gave no words out of the queue. False leaves it on its machine. */
export async function keepAside(audio: JocaAudioAside, app: string | null): Promise<boolean> {
  const pcm = await toPcm16(audio);
  if (!pcm) return false;
  const { jobId: id, sequence: time, options = DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS } = audio;
  const entry = undelivered({ id, time, app, options, bytes: pcm.length });
  if (!(await saveHistory({ ...entry, silent: audio.silent }, pcm))) {
    await removeEntry(id).catch(() => undefined);
    return false;
  }
  void tell(
    audio.silent ? msg("No speech was heard") : msg("The recording is in the dictation history."),
  );
  return true;
}

/** Says once that a recording was cut short with its page. The person decides what to do with it. */
export async function recoverRecordings(): Promise<void> {
  if ((await joinPieces(true)).length > 0)
    await tell(msg("The app closed during a recording. What you said was kept."));
}
