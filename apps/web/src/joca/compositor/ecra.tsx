import type { JocaComposerActionProps } from "@t3tools/client-runtime/state/joca-compositor";
import { formatScreenTimestamp } from "@t3tools/shared/jocaEcraClock";
import { useGT } from "gt-react";
import { Loader2Icon, PauseIcon, PlayIcon, SendIcon, SquareIcon, VideoIcon } from "lucide-react";
import { useEffect } from "react";

import { Button } from "~/components/ui/button";
import { useThreadShell } from "~/state/entities";
import { offerScreenChat } from "../ecra/atalhos";
import { useScreenDrafts } from "../ecra/rascunhos";
import { openJocaScreenPicker } from "../ecra/SeletorAberto";
import { jocaScreenSession, useJocaScreenSession } from "../ecra/sessao";
import type { JocaComposerPiece } from "./tipos";

function BotaoGravarEcra({
  environmentId,
  threadId,
  disabled,
  modelSelection,
  runtimeMode,
}: JocaComposerActionProps) {
  const gt = useGT();
  const threadShell = useThreadShell({ environmentId, threadId });
  const threadTitle = threadShell?.title?.trim() || gt`New thread`;

  const session = useJocaScreenSession();

  const isTargetThread =
    session.target !== null &&
    session.target.environmentId === environmentId &&
    session.target.threadId === threadId;

  const isRecordingHere = session.status === "recording" && isTargetThread;
  const isRecordingElsewhere = session.status === "recording" && !isTargetThread;
  const isPreparing = session.status === "preparing";
  const kept = useScreenDrafts().filter(
    (draft) => draft.sessionId !== session.reviewCapture?.sessionId,
  ).length;

  const supportsCapture =
    typeof navigator !== "undefined" &&
    typeof navigator.mediaDevices?.getDisplayMedia === "function";

  const chat = {
    environmentId,
    threadId,
    threadTitle,
    composer: modelSelection && runtimeMode ? { modelSelection, runtimeMode } : undefined,
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the global shortcut which chat is on screen
  useEffect(() => (disabled ? undefined : offerScreenChat(chat)), [chat, disabled]);

  if (!supportsCapture) return null;

  return isRecordingHere ? (
    <div
      data-testid="joca-screen-inline-controls"
      className="flex items-center gap-1 rounded-md border border-primary/60 bg-background px-2 py-0.5 text-xs"
    >
      <span className="font-mono font-medium">{formatScreenTimestamp(session.elapsedMs)}</span>
      {session.sizeWarning ? (
        <span className="rounded bg-warning/15 px-1 text-2xs font-medium text-warning">
          {gt`Near 50 MB`}
        </span>
      ) : null}
      <Button
        type="button"
        size="icon-xs"
        variant="ghost"
        aria-label={session.paused ? gt`Resume` : gt`Pause`}
        onClick={() => {
          if (session.paused) void jocaScreenSession.resume();
          else void jocaScreenSession.pause();
        }}
      >
        {session.paused ? (
          <PlayIcon aria-hidden className="size-3.5" />
        ) : (
          <PauseIcon aria-hidden className="size-3.5" />
        )}
      </Button>
      <Button
        type="button"
        size="xs"
        variant="ghost"
        onClick={() => void jocaScreenSession.stopForReview()}
      >
        <SquareIcon aria-hidden className="size-3" />
        {gt`Stop`}
      </Button>
      <Button
        type="button"
        size="xs"
        variant="default"
        onClick={() => void jocaScreenSession.stopAndSend()}
      >
        <SendIcon aria-hidden className="size-3" />
        {gt`Send`}
      </Button>
    </div>
  ) : isRecordingElsewhere ? (
    <Button
      type="button"
      size="xs"
      variant="ghost-warning"
      disabled
      data-testid="joca-screen-busy-indicator"
      aria-label={gt`Recording in progress`}
      title={
        session.target
          ? `${gt`Recording for`}: ${session.target.threadTitle}`
          : gt`Recording in progress`
      }
    >
      <VideoIcon aria-hidden className="size-3.5" />
      <span>{gt`Recording in progress`}</span>
    </Button>
  ) : (
    <Button
      type="button"
      size={kept > 0 ? "xs" : "icon-xs"}
      variant="ghost"
      disabled={disabled}
      aria-label={
        isPreparing
          ? gt`Preparing recording...`
          : kept > 0
            ? gt`Record screen, ${kept} waiting to be sent`
            : gt`Record screen`
      }
      title={kept > 0 ? gt`Recordings waiting to be sent` : gt`Record screen while explaining`}
      onClick={() => {
        if (session.reviewCapture) jocaScreenSession.openReview();
        else openJocaScreenPicker(chat);
      }}
    >
      {isPreparing ? (
        <Loader2Icon aria-hidden className="size-4 animate-spin" />
      ) : (
        <VideoIcon aria-hidden className="size-4" />
      )}
      {kept > 0 ? <span className="font-mono text-2xs">{kept}</span> : null}
    </Button>
  );
}

export const piece: JocaComposerPiece = {
  Action: BotaoGravarEcra,
};
