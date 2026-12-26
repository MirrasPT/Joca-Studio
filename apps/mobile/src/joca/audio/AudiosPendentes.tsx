import { jocaAudioLabel, jocaAudioNote } from "@t3tools/client-runtime/state/joca-audio-labels";
import { jocaAudiosOfChat, type JocaPendingAudio } from "@t3tools/client-runtime/state/joca-audio";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { createAudioPlayer } from "expo-audio";
import { File, Paths } from "expo-file-system";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ScrollView, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { IconButton } from "../../components/ui/IconButton";
import { cn } from "../../lib/cn";
import { createAudioPlaybackSession, disposeAudioPlayer } from "../../lib/audioSession";
import {
  chooseJocaAudio,
  jocaAudioSendsFromDraft,
  readJocaAudio,
  readJocaAudios,
  subscribeJocaAudios,
} from "./fila";

/** The audios of one chat that are not text yet, in the order they were recorded. */
export function JocaPendingAudios(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly maxWidth: number | undefined;
}) {
  const gt = useGT();
  const all = useSyncExternalStore(subscribeJocaAudios, readJocaAudios);
  const audios = jocaAudiosOfChat(all, props.environmentId, props.threadId);
  if (audios.length === 0) return null;
  return (
    <ScrollView
      accessibilityLabel={gt`Audios on their way`}
      className="max-h-56 w-full grow-0 self-center"
      contentContainerClassName="items-end gap-1 px-3 pt-1.5"
      style={{ maxWidth: props.maxWidth }}
      keyboardShouldPersistTaps="handled"
      nestedScrollEnabled
    >
      {audios.map((audio) => (
        <PendingAudio key={audio.jobId} audio={audio} />
      ))}
    </ScrollView>
  );
}

function PendingAudio({ audio }: { readonly audio: JocaPendingAudio }) {
  const gt = useGT();
  const m = useMessages();
  const { jobId, choices } = audio;
  const [busy, setBusy] = useState(false);
  const failed = audio.status === "failed";
  const note = jocaAudioNote(audio, jocaAudioSendsFromDraft(jobId));
  const choose = async (choice: JocaPendingAudio["choices"][number]) => {
    setBusy(true);
    const done = await chooseJocaAudio(jobId, choice).catch(() => false);
    setBusy(false);
    if (!done) Dialog.alert(gt`That did not go through. Check the audio and try again.`);
  };
  return (
    <View className="max-w-full rounded-2xl bg-secondary pl-3">
      <View className="flex-row items-center gap-2">
        <SymbolView name="mic" size={14} tintColorClassName="accent-icon-muted" />
        <Text
          accessibilityLiveRegion="polite"
          className={cn(
            "min-w-0 shrink text-sm",
            failed ? "text-danger-foreground" : "text-foreground",
          )}
        >
          {m(jocaAudioLabel(audio))}
        </Text>
        {audio.sent && !failed ? (
          <Text className="text-xs text-foreground-muted">{gt`Sent`}</Text>
        ) : null}
        <Listen jobId={jobId} />
        {choices.includes("cancel") ? (
          <IconButton
            accessibilityLabel={gt`Cancel this audio`}
            icon="xmark"
            disabled={busy}
            onPress={() => void choose("cancel")}
          />
        ) : null}
      </View>
      {note === null ? null : (
        <Text className="pr-3 pb-1.5 text-xs text-foreground-muted">{m(note)}</Text>
      )}
      {choices.some((choice) => choice !== "cancel") ? (
        <View className="-ml-3 flex-row flex-wrap">
          {choices.includes("retry") ? (
            <Button
              label={gt`Try again`}
              tone="text"
              size="compact"
              disabled={busy}
              onPress={() => void choose("retry")}
            />
          ) : null}
          {choices.includes("send") ? (
            <Button
              label={gt({ context: "verb, sends the audio's text to the chat" })`Send`}
              tone="text"
              size="compact"
              disabled={busy}
              onPress={() => void choose("send")}
            />
          ) : null}
          {choices.includes("elsewhere") ? (
            <Button
              label={gt`Transcribe on another machine`}
              tone="text"
              size="compact"
              disabled={busy}
              onPress={() => void choose("elsewhere")}
            />
          ) : null}
          {choices.includes("skip") ? (
            <Button
              label={gt`Let the next ones go`}
              tone="text"
              size="compact"
              disabled={busy}
              onPress={() => void choose("skip")}
            />
          ) : null}
          {choices.includes("draft") ? (
            <Button
              label={gt`Move to draft`}
              tone="text"
              size="compact"
              disabled={busy}
              onPress={() => void choose("draft")}
            />
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

async function openPlayer(jobId: string, onStop: () => void): Promise<() => void> {
  const audio = await readJocaAudio(jobId);
  if (!audio) throw new Error("This audio is not on this phone nor on a connected machine.");
  const file = new File(
    Paths.cache,
    `joca-audio-${jobId}.${audio.mimeType === "audio/mp4" ? "m4a" : "wav"}`,
  );
  file.create({ overwrite: true, intermediates: true });
  file.write(audio.bytes);
  const player = createAudioPlayer(file.uri);
  let open = true;
  const close = () => {
    if (!open) return;
    open = false;
    playback.stop();
    status.remove();
    disposeAudioPlayer(player);
    file.delete();
    onStop();
  };
  const playback = createAudioPlaybackSession(player, false, (requested) => {
    if (!requested) close();
  });
  const status = player.addListener("playbackStatusUpdate", ({ didJustFinish, error }) => {
    if (didJustFinish || error) close();
  });
  await playback.play();
  return close;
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
    const finish = () => {
      stopped = true;
      stopRef.current = null;
      setPlaying(false);
    };
    stopRef.current = finish;
    setPlaying(true);
    try {
      const close = await openPlayer(jobId, finish);
      if (stopped) close();
      else stopRef.current = close;
    } catch {
      if (stopped) return;
      finish();
      Dialog.alert(gt`This audio can't be played now.`);
    }
  };
  return (
    <IconButton
      accessibilityLabel={playing ? gt`Stop the audio` : gt`Listen to the audio`}
      icon={playing ? "stop.fill" : "play"}
      onPress={() => void listen()}
    />
  );
}
