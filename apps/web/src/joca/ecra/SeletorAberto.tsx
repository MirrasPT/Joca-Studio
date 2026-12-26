/**
 * The source picker, open for one chat. It lives at the root because the composer rebuilds its
 * buttons when a turn ends, which closed the picker under the person choosing.
 */
import type {
  JocaDesktopRecoverableRecording,
  JocaScreenPreparationPolicy,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useSyncExternalStore } from "react";

import { toastManager } from "~/components/ui/toast";
import { updateClientSettings, useClientSettings } from "~/hooks/useSettings";
import { readThreadShells } from "~/state/entities";
import { personSync, usePersonSettings } from "../definicoes/pessoa";
import { inPortuguese } from "../i18n";
import { readDesktopDraftAsBlob, readDesktopDraftTimeline } from "./gravador";
import { useScreenStatus } from "./PecaDeVideo";
import {
  discardScreenDraft,
  readReviewEdits,
  refreshScreenDrafts,
  useScreenDrafts,
} from "./rascunhos";
import { SeletorFonte, type ChosenScreenTarget } from "./SeletorFonte";
import { jocaScreenSession, type JocaScreenTarget, useJocaScreenSession } from "./sessao";

let pickerChat: JocaScreenTarget | null = null;
const listeners = new Set<() => void>();

function setPickerChat(next: JocaScreenTarget | null): void {
  pickerChat = next;
  for (const listener of listeners) listener();
}

export function openJocaScreenPicker(chat: JocaScreenTarget): void {
  void refreshScreenDrafts();
  setPickerChat(chat);
}

const closePicker = () => setPickerChat(null);

export function SeletorAberto() {
  const gt = useGT();
  const { jocaScreenPreparation: policy } = usePersonSettings();
  const geminiAck = useClientSettings((s) => s.jocaScreenCloudNoticeAck);
  const antigravityAck = useClientSettings((s) => s.jocaScreenAntigravityNoticeAck);
  const session = useJocaScreenSession();
  const drafts = useScreenDrafts();
  const chat = useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => pickerChat,
    () => null,
  );

  const { status, changeVideoTool } = useScreenStatus(chat?.environmentId ?? null);
  const cloudNotice =
    policy === "gemini-if-connected" && !geminiAck && status?.geminiConnected !== false
      ? policy
      : policy === "antigravity" && !antigravityAck
        ? policy
        : null;

  const handleStartCapture = async (chat: JocaScreenTarget, target: ChosenScreenTarget) => {
    closePicker();
    // The small window has no translation layer of its own.
    const [
      label,
      title,
      pausedTitle,
      pause,
      resume,
      stop,
      send,
      noMicrophone,
      mouseNotFollowed,
      marked,
    ] = await Promise.all(
      [
        target.label,
        gt`Recording screen`,
        gt`Recording paused`,
        gt`Pause`,
        gt`Resume`,
        gt`Stop`,
        gt`Send`,
        gt`No microphone`,
        gt`The mouse is not being followed`,
        gt`Moment marked`,
      ].map(inPortuguese),
    );
    await jocaScreenSession.startRecording({
      target: chat,
      sourceId: target.sourceId,
      kind: target.kind,
      label: label!,
      displayBounds: target.displayBounds,
      regionBounds: target.regionBounds,
      scaleFactor: target.scaleFactor,
      labels: {
        title: title!,
        pausedTitle: pausedTitle!,
        marked: marked!,
        pause: pause!,
        resume: resume!,
        stop: stop!,
        send: send!,
        noMicrophone: noMicrophone!,
        mouseNotFollowed: mouseNotFollowed!,
      },
    });
  };

  const handleRecoverDraft = async (
    chat: JocaScreenTarget,
    draft: JocaDesktopRecoverableRecording,
  ) => {
    closePicker();
    try {
      const [blob, timeline, voice] = await Promise.all([
        readDesktopDraftAsBlob(draft.sessionId, draft.mimeType),
        readDesktopDraftTimeline(draft.sessionId),
        draft.audioPath
          ? readDesktopDraftAsBlob(draft.sessionId, "application/octet-stream", "audio")
          : undefined,
      ]);
      if (!blob || blob.size === 0) {
        toastManager.add({
          type: "error",
          title: gt`This recording is empty`,
          description: gt`Nothing was recorded in it. You can delete it from the list.`,
        });
        return;
      }
      // Back to the chat it was recorded in; only a chat that is gone leaves it to this one.
      const origin = readThreadShells().find((shell) => shell.id === draft.threadId);
      jocaScreenSession.openRecoveredDraft(
        origin
          ? {
              environmentId: origin.environmentId,
              threadId: origin.id,
              threadTitle: origin.title.trim() || gt`New thread`,
            }
          : chat,
        {
          sessionId: draft.sessionId,
          mimeType: draft.mimeType,
          durationMs: timeline?.durationMs || draft.durationMs,
          width: draft.width,
          height: draft.height,
          timeline: timeline ?? {
            width: draft.width,
            height: draft.height,
            durationMs: draft.durationMs,
            samples: [],
            clicks: [],
          },
          previewUrl: URL.createObjectURL(blob),
          videoBlob: blob,
          voice: voice?.size ? voice : undefined,
          desktopBacked: true,
        },
        { edits: readReviewEdits(draft.sessionId), originMissing: origin === undefined },
      );
    } catch {
      toastManager.add({ type: "error", title: gt`Couldn't prepare screen recording` });
    }
  };

  const handleAckCloudNotice = (choice: JocaScreenPreparationPolicy) => {
    void updateClientSettings(
      policy === "antigravity"
        ? { jocaScreenAntigravityNoticeAck: true }
        : { jocaScreenCloudNoticeAck: true },
    );
    if (choice !== policy) {
      void personSync.change({ jocaScreenPreparation: choice }).catch(() => undefined);
    }
  };

  return (
    <SeletorFonte
      open={chat !== null}
      onOpenChange={(open) => {
        if (!open) closePicker();
      }}
      cloudNotice={cloudNotice}
      onAckCloudNotice={handleAckCloudNotice}
      videoTool={status?.videoTool ?? null}
      onChangeVideoTool={(action) => void changeVideoTool(action)}
      drafts={drafts.filter((draft) => draft.sessionId !== session.reviewCapture?.sessionId)}
      onChoose={(target) => {
        if (chat) void handleStartCapture(chat, target);
      }}
      onRecoverDraft={(draft) => {
        if (chat) void handleRecoverDraft(chat, draft);
      }}
      onDiscardDraft={(sessionId) => void discardScreenDraft(sessionId)}
    />
  );
}
