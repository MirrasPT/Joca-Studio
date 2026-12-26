import { useAtomValue } from "@effect/atom-react";
import type { ClientSettingsPatch, KeybindingShortcut } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { useSyncExternalStore } from "react";

import { SettingsRow, SettingsSection } from "~/components/settings/settingsLayout";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { toastManager } from "~/components/ui/toast";
import { updateClientSettings, useClientSettings } from "~/hooks/useSettings";
import { localEnvironmentIdAtom } from "~/state/primaryEnvironment";
import { EscolherAtalho } from "../atalhos/EscolherAtalho";
import { ponteDosAtalhos } from "../atalhos/ponte";
import { personSync, usePersonSettings } from "../definicoes/pessoa";
import type { JocaSettingsRenderer } from "../definicoes/tipos";
import { useScreenStatus, VideoToolControls } from "./PecaDeVideo";
import { readScreenShortcut, watchScreenShortcuts } from "./arranque";
import { SCREEN_POLICIES, useScreenPolicyTexts } from "./politica";
import { ponteDoEcra } from "./ponte";

function Atalhos() {
  const gt = useGT();
  const record = useClientSettings((s) => s.jocaScreenRecordShortcut);
  const mark = useClientSettings((s) => s.jocaScreenMarkShortcut);
  const recordState = useSyncExternalStore(watchScreenShortcuts, () =>
    readScreenShortcut("joca.screen.record"),
  );
  const markState = useSyncExternalStore(watchScreenShortcuts, () =>
    readScreenShortcut("joca.screen.mark"),
  );
  if (!ponteDoEcra() || !ponteDosAtalhos()) return null;
  const save = (patch: ClientSettingsPatch) =>
    void updateClientSettings(patch).catch(() => {
      toastManager.add({ type: "error", title: gt`Couldn't save the change` });
    });
  const rows = [
    {
      id: "ecra-atalho-gravar",
      command: "joca.screen.record",
      title: gt`Shortcut to record the screen`,
      description: gt`In any program: the first press asks what to record, the next one stops and opens the review. Nothing is sent by itself. Only on this computer.`,
      value: record,
      state: recordState,
      change: (value: KeybindingShortcut | null) => save({ jocaScreenRecordShortcut: value }),
    },
    {
      id: "ecra-atalho-marcar",
      command: "joca.screen.mark",
      title: gt`Shortcut to mark a moment`,
      description: gt`While recording, marks this moment so that its picture goes to the chat. Only on this computer.`,
      value: mark,
      state: markState,
      change: (value: KeybindingShortcut | null) => save({ jocaScreenMarkShortcut: value }),
    },
  ] as const;
  return rows.map((row) => (
    <SettingsRow
      key={row.id}
      id={row.id}
      devicePreference
      title={row.title}
      description={row.description}
      control={
        <EscolherAtalho
          command={row.command}
          label={row.title}
          value={row.value}
          offLabel={gt`Reset`}
          refused={row.value && row.state && !row.state.registered ? row.state : null}
          onChange={row.change}
        />
      }
    />
  ));
}

function SeccaoGravacaoEcra() {
  const gt = useGT();
  const { jocaScreenPreparation: policy } = usePersonSettings();
  const { labels, leaves } = useScreenPolicyTexts();
  const { status, changeVideoTool } = useScreenStatus(useAtomValue(localEnvironmentIdAtom));
  const videoTool = status?.videoTool;

  return (
    <SettingsSection title={<T>Screen recording</T>}>
      <SettingsRow
        id="ecra-preparacao"
        title={gt`Who prepares the recording`}
        description={leaves[policy]}
        control={
          <Select
            value={policy}
            onValueChange={(value) => {
              if (value) {
                void personSync.change({ jocaScreenPreparation: value }).catch(() => {
                  toastManager.add({ type: "error", title: gt`Couldn't save the change` });
                });
              }
            }}
          >
            <SelectTrigger
              size="sm"
              className="w-full sm:w-56"
              aria-label={gt`Who prepares the recording`}
            >
              <SelectValue>{labels[policy]}</SelectValue>
            </SelectTrigger>
            <SelectPopup align="end" alignItemWithTrigger={false}>
              {SCREEN_POLICIES.map((value) => (
                <SelectItem key={value} value={value}>
                  {labels[value]}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        }
      />
      <Atalhos />
      {videoTool && videoTool.state !== "unsupported" ? (
        <SettingsRow
          id="ecra-ffmpeg"
          title={gt`Images from the video (FFmpeg)`}
          description={
            videoTool.state === "system"
              ? gt`This computer already has FFmpeg.`
              : videoTool.state === "downloaded"
                ? gt`Downloaded by the app.`
                : gt`Without FFmpeg, the chat gets the whole video and the text, without images.`
          }
          control={
            <VideoToolControls
              tool={videoTool}
              onChange={(action) => void changeVideoTool(action)}
            />
          }
        />
      ) : null}
    </SettingsSection>
  );
}

export const renderSection: JocaSettingsRenderer = () => <SeccaoGravacaoEcra />;
