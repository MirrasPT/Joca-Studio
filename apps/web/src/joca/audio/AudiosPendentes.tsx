import { jocaAudioLabel, jocaAudioNote } from "@t3tools/client-runtime/state/joca-audio-labels";
import { jocaAudiosOfChat, type JocaPendingAudio } from "@t3tools/client-runtime/state/joca-audio";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import {
  ArrowDownIcon,
  MicIcon,
  MonitorIcon,
  PencilIcon,
  PlayIcon,
  RotateCcwIcon,
  SendIcon,
  SquareIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import { Button } from "../../components/ui/button";
import { toastManager } from "../../components/ui/toast";
import {
  chooseJocaAudio,
  jocaAudioSendsFromDraft,
  readJocaAudio,
  readJocaAudios,
  subscribeJocaAudios,
} from "./fila";

/** The audios of one chat that are not text yet, in the order they were recorded. */
export function useJocaPendingAudios(environmentId: EnvironmentId, threadId: ThreadId) {
  const all = useSyncExternalStore(subscribeJocaAudios, readJocaAudios);
  return jocaAudiosOfChat(all, environmentId, threadId);
}

export function JocaPendingAudios({
  audios,
}: {
  readonly audios: ReadonlyArray<JocaPendingAudio>;
}) {
  const gt = useGT();
  return (
    <ul
      aria-label={gt`Audios on their way`}
      className="mx-auto flex w-full max-w-(--chat-content-max-width) flex-col items-end gap-1 pb-2"
    >
      {audios.map((audio) => (
        <PendingAudio key={audio.jobId} audio={audio} />
      ))}
    </ul>
  );
}

function PendingAudio({ audio }: { readonly audio: JocaPendingAudio }) {
  const gt = useGT();
  const m = useMessages();
  const { jobId, choices } = audio;
  const note = jocaAudioNote(audio, jocaAudioSendsFromDraft(jobId));
  const [busy, setBusy] = useState(false);
  const choose = async (choice: JocaPendingAudio["choices"][number]) => {
    setBusy(true);
    // `.finally`, not try/finally: the React Compiler skips components that use the latter.
    const chosen = await chooseJocaAudio(jobId, choice).finally(() => setBusy(false));
    if (!chosen)
      toastManager.add({
        type: "warning",
        title: gt`That did not go through. Check the audio and try again.`,
      });
  };
  return (
    <li className="flex max-w-full flex-wrap items-center justify-end gap-1 rounded-2xl bg-secondary py-1 ps-3 pe-1 text-sm">
      <span className="flex min-w-0 items-start gap-1">
        <MicIcon aria-hidden className="mt-0.75 size-3.5 shrink-0 text-muted-foreground" />
        <span
          role="status"
          className={audio.status === "failed" ? "text-destructive-foreground" : "text-foreground"}
        >
          {m(jocaAudioLabel(audio))}
          {note === null ? null : <span className="text-muted-foreground"> · {m(note)}</span>}
        </span>
      </span>
      <Listen jobId={jobId} />
      {choices.includes("retry") ? (
        <Button size="xs" variant="ghost" disabled={busy} onClick={() => void choose("retry")}>
          <RotateCcwIcon />
          {gt`Try again`}
        </Button>
      ) : null}
      {choices.includes("send") ? (
        <Button size="xs" variant="ghost" disabled={busy} onClick={() => void choose("send")}>
          <SendIcon />
          {gt({ context: "verb, sends the audio's text to the chat" })`Send`}
        </Button>
      ) : null}
      {choices.includes("elsewhere") ? (
        <Button size="xs" variant="ghost" disabled={busy} onClick={() => void choose("elsewhere")}>
          <MonitorIcon />
          {gt`Transcribe on another machine`}
        </Button>
      ) : null}
      {choices.includes("skip") ? (
        <Button size="xs" variant="ghost" disabled={busy} onClick={() => void choose("skip")}>
          <ArrowDownIcon />
          {gt`Let the next ones go`}
        </Button>
      ) : null}
      {choices.includes("draft") ? (
        <Button size="xs" variant="ghost" disabled={busy} onClick={() => void choose("draft")}>
          <PencilIcon />
          {gt`Move to draft`}
        </Button>
      ) : null}
      {choices.includes("cancel") ? (
        <Button
          size="icon-xs"
          variant="ghost-muted"
          aria-label={gt`Cancel this audio`}
          disabled={busy}
          onClick={() => void choose("cancel")}
        >
          <XIcon />
        </Button>
      ) : null}
    </li>
  );
}

function Listen({ jobId }: { readonly jobId: string }) {
  const gt = useGT();
  const [playing, setPlaying] = useState(false);
  const stopRef = useRef<(() => void) | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- silences the player when its row leaves the screen
  useEffect(() => () => stopRef.current?.(), []);
  const listen = async () => {
    if (stopRef.current) return stopRef.current();
    let stopped = false;
    stopRef.current = () => {
      stopped = true;
      stopRef.current = null;
      setPlaying(false);
    };
    setPlaying(true);
    const file = await readJocaAudio(jobId).catch(() => null);
    if (stopped) return;
    if (!file) {
      stopRef.current();
      toastManager.add({ type: "error", title: gt`This audio can't be played now.` });
      return;
    }
    const url = URL.createObjectURL(
      new Blob([new Uint8Array(file.bytes)], { type: file.mimeType }),
    );
    const player = new Audio(url);
    const stop = () => {
      stopRef.current = null;
      player.pause();
      URL.revokeObjectURL(url);
      setPlaying(false);
    };
    stopRef.current = stop;
    player.addEventListener("ended", stop, { once: true });
    await player.play().catch(stop);
  };
  return (
    <Button
      size="icon-xs"
      variant="ghost-muted"
      aria-label={playing ? gt`Stop the audio` : gt`Listen to the audio`}
      onClick={() => void listen()}
    >
      {playing ? <SquareIcon /> : <PlayIcon />}
    </Button>
  );
}
