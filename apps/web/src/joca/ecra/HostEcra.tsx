/**
 * App-wide screen recording host mounted at the root layout so Review opens and active recording
 * controls remain available even after switching chats or visiting Settings/Assistants.
 */
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { formatScreenTimestamp } from "@t3tools/shared/jocaEcraClock";
import { useLocation } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { Loader2Icon, PauseIcon, PlayIcon, SendIcon, SquareIcon } from "lucide-react";
import { useEffect } from "react";

import { Button } from "~/components/ui/button";
import { toastManager } from "~/components/ui/toast";
import { useComposerDraftStore } from "~/composerDraftStore";
import { usePersonSettings } from "../definicoes/pessoa";
import type { ScreenSendProblem } from "./gravador";
import { RevisaoGravacao } from "./RevisaoGravacao";
import { SeletorAberto } from "./SeletorAberto";
import { jocaScreenSession, setJocaScreenSessionNotifier, useJocaScreenSession } from "./sessao";

export function JocaScreenHost() {
  const gt = useGT();
  const pathname = useLocation({ select: (location) => location.pathname });
  const { jocaScreenPreparation: policy } = usePersonSettings();
  const session = useJocaScreenSession();

  const problemText = (problem: ScreenSendProblem | null | undefined): string => {
    switch (problem) {
      case "unreachable":
        return gt`The connection failed. Your recording is safe: try again.`;
      case "transcription":
        return gt`Your voice could not be turned into text. Choose whether to try again or send without it.`;
      case "video-tool":
        return gt`The program that cuts videos is missing on this computer. Send the whole video, or get FFmpeg in Settings.`;
      case "too-large":
        return gt`The recording is over 50 MB. Trim it and try again.`;
      default:
        return gt`Something went wrong. Your recording is safe: try again.`;
    }
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- connects the module-level recording store to the app toast manager
  useEffect(() => {
    return setJocaScreenSessionNotifier((event) => {
      if (event.code === "size-warning") {
        toastManager.add({
          type: "warning",
          title: gt`Approaching the 50 MB size limit. Wrap up soon.`,
        });
      } else if (event.code === "size-limit") {
        toastManager.add({
          type: "warning",
          title: gt`Recording stopped automatically near the 50 MB limit so it can still be sent. You can trim it or send it as is.`,
        });
      } else if (event.code === "sent") {
        toastManager.add({
          type: "success",
          title: gt`Recording sent to chat`,
          ...(event.fallbackReason
            ? { description: gt`Gemini unavailable; prepared on this computer.` }
            : {}),
        });
      } else if (event.code === "start-error") {
        toastManager.add({
          type: "error",
          title: gt`Couldn't start screen recording`,
          description: gt`Check that the app may record the screen, and choose what to share again.`,
        });
      } else if (event.code === "kept") {
        toastManager.add({
          type: "success",
          title: gt`Recording kept on this computer`,
          description: gt`Open it from the record button of any chat.`,
        });
      } else if (event.code === "send-error") {
        toastManager.add({
          type: "error",
          title: gt`Couldn't prepare screen recording`,
          description: problemText(event.problem),
        });
      }
    });
  }, [gt, problemText]);

  const active = session.status !== "idle";
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks before a reload that would lose a video kept only in this page
  useEffect(() => {
    if (!active) return;
    const warn = (event: BeforeUnloadEvent) => {
      if (jocaScreenSession.holdsUnsavedVideo()) event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [active]);

  const decodedPathname = (() => {
    try {
      return decodeURIComponent(pathname);
    } catch {
      return pathname;
    }
  })();
  const targetDraftId = useComposerDraftStore((store) =>
    session.target
      ? store.getDraftIdByRef(scopeThreadRef(session.target.environmentId, session.target.threadId))
      : null,
  );
  const onTargetThreadRoute =
    session.target !== null &&
    (decodedPathname.includes(session.target.threadId) ||
      (targetDraftId !== null && decodedPathname.includes(targetDraftId)));

  const showFloatingBar =
    session.status === "recording" && session.target !== null && !onTargetThreadRoute;

  return (
    <>
      {showFloatingBar && session.target ? (
        <div
          data-testid="joca-screen-floating-bar"
          className="fixed right-4 bottom-4 z-50 flex items-center gap-2 rounded-lg border border-primary/60 bg-background px-3 py-2 text-xs shadow-lg"
        >
          <span className="max-w-44 truncate font-medium text-foreground">
            {gt`Recording for`}: {session.target.threadTitle}
          </span>
          <span className="font-mono font-medium text-primary">
            {formatScreenTimestamp(session.elapsedMs)}
          </span>
          {session.sizeWarning ? (
            <span className="rounded bg-warning/15 px-1.5 py-0.5 text-2xs font-medium text-warning">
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
      ) : null}

      {session.reviewCapture && !session.reviewOpen ? (
        <div
          data-testid="joca-screen-waiting"
          role="status"
          className="fixed right-4 bottom-4 z-50 flex items-center gap-2 rounded-lg border border-border bg-background px-3 py-2 text-xs shadow-lg"
        >
          {session.status === "preparing" ? (
            <Loader2Icon aria-hidden className="size-3.5 animate-spin" />
          ) : null}
          <span className="font-medium">
            {session.status === "preparing"
              ? gt`Preparing recording...`
              : session.sendProblem
                ? gt`The recording was not sent`
                : gt`A recording is waiting`}
          </span>
          <Button
            type="button"
            size="xs"
            variant="secondary"
            onClick={() => jocaScreenSession.openReview()}
          >
            {gt`Open`}
          </Button>
        </div>
      ) : null}

      <SeletorAberto />

      <RevisaoGravacao
        capture={session.reviewOpen ? session.reviewCapture : null}
        destinationChatTitle={session.target?.threadTitle ?? null}
        sizeLimitNotice={
          session.sizeLimitReached
            ? gt`Recording stopped automatically near the 50 MB limit so it can still be sent. You can trim it or send it as is.`
            : null
        }
        defaultPolicy={policy}
        words={session.reviewWords}
        initialTranscript={session.reviewTranscript}
        transcription={session.transcription}
        voiceModelMissing={session.voiceModelMissing}
        edits={session.reviewEdits}
        originMissing={session.originMissing}
        sending={session.status === "preparing"}
        // The question about the text is asked next to the text.
        sendError={
          session.sendProblem && session.sendProblem !== "transcription"
            ? problemText(session.sendProblem)
            : null
        }
        onSend={(opts) => void jocaScreenSession.sendFromReview(opts)}
        onDelete={() => void jocaScreenSession.discardReview()}
        onKeep={(edits) => jocaScreenSession.keepForLater(edits)}
        onHide={() => jocaScreenSession.hideReview()}
        onCancelSending={() => void jocaScreenSession.cancelSending()}
        onTranscribeAgain={() => jocaScreenSession.transcribeAgain()}
      />
    </>
  );
}
