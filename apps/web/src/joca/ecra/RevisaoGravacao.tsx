import type { JocaScreenPreparationPolicy, JocaScreenTranscriptWord } from "@t3tools/contracts";
import {
  editScreenText,
  formatScreenTimestamp,
  screenCutEnd,
  screenEditInCut,
  screenHeardInCut,
  screenWordsInCut,
  splitWordsIntoSentences,
  type ScreenTextEdit,
} from "@t3tools/shared/jocaEcraClock";
import { useGT } from "gt-react";
import { ClockIcon, Loader2Icon, SendIcon, Trash2Icon } from "lucide-react";
import { useRef, useState } from "react";

import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { Textarea } from "~/components/ui/textarea";
import type { FinishedScreenCapture } from "./gravador";
import { SCREEN_POLICIES, useScreenPolicyTexts } from "./politica";
import type { ReviewEdits } from "./rascunhos";
import type { JocaScreenSessionSnapshot, SendScreenOptions } from "./sessao";

interface RevisaoGravacaoProps {
  readonly capture: FinishedScreenCapture | null;
  readonly destinationChatTitle?: string | null | undefined;
  readonly sizeLimitNotice?: string | null | undefined;
  readonly defaultPolicy: JocaScreenPreparationPolicy;
  /** What was heard in the whole recording, with the time of each word. */
  readonly words: ReadonlyArray<JocaScreenTranscriptWord>;
  readonly initialTranscript: string;
  readonly transcription?: JocaScreenSessionSnapshot["transcription"];
  readonly voiceModelMissing?: boolean;
  readonly edits?: ReviewEdits | null;
  readonly originMissing?: boolean;
  readonly sending: boolean;
  readonly sendError?: string | null | undefined;
  readonly onSend: (options: SendScreenOptions) => void;
  readonly onDelete: () => void;
  readonly onKeep?: (edits: ReviewEdits) => void;
  readonly onHide?: () => void;
  readonly onCancelSending?: () => void;
  readonly onTranscribeAgain?: () => void;
}

/** The text left in a recording kept for later, with the cut it was left under. */
function keptText(
  edits: ReviewEdits | null,
  capture: FinishedScreenCapture | null,
): ScreenTextEdit | null {
  if (!capture || edits?.editedTranscript == null) return null;
  const endMs = screenCutEnd(edits.trimEndMs, capture.durationMs);
  return { text: edits.editedTranscript, cut: { startMs: edits.trimStartMs, endMs }, over: null };
}

export function RevisaoGravacao({
  capture,
  destinationChatTitle = null,
  sizeLimitNotice = null,
  defaultPolicy,
  words,
  initialTranscript,
  transcription = "unknown",
  voiceModelMissing = false,
  edits = null,
  originMissing = false,
  sending,
  sendError = null,
  onSend,
  onDelete,
  onKeep,
  onHide,
  onCancelSending,
  onTranscribeAgain,
}: RevisaoGravacaoProps) {
  const gt = useGT();
  const policyTexts = useScreenPolicyTexts();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [durationMs, setDurationMs] = useState(capture?.durationMs ?? 0);
  const [trimStartMs, setTrimStartMs] = useState(edits?.trimStartMs ?? 0);
  /** Null while the person has not moved the end. */
  const [trimEndMs, setTrimEndMs] = useState(edits?.trimEndMs ?? null);
  const [policy, setPolicy] = useState<JocaScreenPreparationPolicy>(edits?.policy ?? defaultPolicy);
  /** Null until the person types, so the text heard shows as soon as it arrives. */
  const [typed, setTyped] = useState(() => keptText(edits, capture));
  const [lastSessionId, setLastSessionId] = useState<string | null>(capture?.sessionId ?? null);

  if (capture && capture.sessionId !== lastSessionId) {
    setLastSessionId(capture.sessionId);
    setDurationMs(capture.durationMs);
    setTrimStartMs(edits?.trimStartMs ?? 0);
    setTrimEndMs(edits?.trimEndMs ?? null);
    setPolicy(edits?.policy ?? defaultPolicy);
    setTyped(keptText(edits, capture));
  }

  if (!capture) return null;

  const effectiveDuration = Math.max(durationMs, capture.durationMs, 1000);
  const cutEndMs = screenCutEnd(
    trimEndMs === null ? null : Math.max(trimStartMs + 500, trimEndMs),
    capture.durationMs,
  );
  const clampedEnd = cutEndMs ?? effectiveDuration;
  const cut = { startMs: trimStartMs, endMs: cutEndMs };

  const seekTo = (ms: number) => {
    const el = videoRef.current;
    if (!el) return;
    el.currentTime = Math.max(0, ms / 1000);
    void el.play().catch(() => undefined);
  };

  // The box holds only what will be sent.
  const transcript = typed
    ? screenEditInCut(typed, words, cut)
    : screenHeardInCut(initialTranscript, words, cut);
  const segments = splitWordsIntoSentences(screenWordsInCut(words, cut));
  const voiceFailed = transcription === "failed" && !transcript.trim();
  // Until the words have their times, typed text cannot be cut with the video.
  const waitingForWords = typed !== null && transcription === "running";
  const send = () =>
    onSend({
      trimStartMs,
      trimEndMs: cutEndMs,
      policy,
      ...(typed ? { editedTranscript: transcript } : {}),
      ...(transcription === "failed" ? { allowWithoutTranscript: true } : {}),
    });

  return (
    // Esc or a click outside must not delete a recording: only the Delete button does.
    <Dialog open disablePointerDismissal>
      <DialogPopup className="max-w-2xl" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>{gt`Review recording`}</DialogTitle>
          <DialogDescription>
            {destinationChatTitle ? (
              <>
                {gt`Destination chat`}: {destinationChatTitle}
              </>
            ) : (
              gt`Check the video and the text before sending.`
            )}
          </DialogDescription>
        </DialogHeader>

        <DialogPanel>
          <div className="flex flex-col gap-4">
            {originMissing ? (
              <div
                role="status"
                className="rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-warning"
              >
                {gt`The chat where this was recorded no longer exists. It will be sent to this one.`}
              </div>
            ) : null}
            {sizeLimitNotice ? (
              <div
                role="status"
                className="rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-warning"
              >
                {sizeLimitNotice}
              </div>
            ) : null}
            {sendError ? (
              <div
                role="alert"
                className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
              >
                {sendError}
              </div>
            ) : null}
            <video
              ref={videoRef}
              src={capture.previewUrl}
              controls
              playsInline
              onLoadedMetadata={(event) => {
                const d = event.currentTarget.duration;
                if (Number.isFinite(d) && d > 0) {
                  const ms = Math.round(d * 1000);
                  setDurationMs(ms);
                }
              }}
              onTimeUpdate={(event) => {
                const curMs = event.currentTarget.currentTime * 1000;
                if (curMs < trimStartMs) event.currentTarget.currentTime = trimStartMs / 1000;
                else if (curMs > clampedEnd) {
                  event.currentTarget.pause();
                  event.currentTarget.currentTime = clampedEnd / 1000;
                }
              }}
              className="aspect-video max-h-72 w-full rounded-lg bg-black object-contain"
            />

            <div className="flex flex-col gap-2 rounded-lg border border-border p-3">
              <div className="flex items-center justify-between text-xs font-medium">
                <span>{gt`Trim start and end`}</span>
                <span className="font-mono text-muted-foreground">
                  {formatScreenTimestamp(trimStartMs)} - {formatScreenTimestamp(clampedEnd)}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <label className="flex flex-col gap-1 text-xs text-muted-foreground">
                  <span>
                    {gt`Start`} ({formatScreenTimestamp(trimStartMs)})
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={Math.max(0, clampedEnd - 500)}
                    step={250}
                    value={trimStartMs}
                    onChange={(event) => {
                      const next = Number(event.target.value);
                      setTrimStartMs(next);
                      if (videoRef.current) videoRef.current.currentTime = next / 1000;
                    }}
                  />
                </label>
                <label className="flex flex-col gap-1 text-xs text-muted-foreground">
                  <span>
                    {gt`End`} ({formatScreenTimestamp(clampedEnd)})
                  </span>
                  <input
                    type="range"
                    min={Math.min(effectiveDuration, trimStartMs + 500)}
                    max={effectiveDuration}
                    step={250}
                    value={trimEndMs ?? effectiveDuration}
                    onChange={(event) => setTrimEndMs(Number(event.target.value))}
                  />
                </label>
              </div>
            </div>

            <div className="flex flex-col gap-2">
              <span className="font-medium text-xs">{gt`Transcript`}</span>
              {transcription === "running" ? (
                <p
                  role="status"
                  className="flex items-center gap-1.5 text-muted-foreground text-xs"
                >
                  <Loader2Icon aria-hidden className="size-3.5 animate-spin" />
                  {gt`Turning your voice into text...`}
                </p>
              ) : null}
              {voiceFailed ? (
                <div
                  role="alert"
                  className="flex flex-col gap-2 rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-xs"
                >
                  <span>
                    {voiceModelMissing
                      ? gt`There is no voice model on this computer yet. Download one in Settings, under Voice, and try again. You can also write the text yourself or send without it.`
                      : gt`Your voice could not be turned into text. You can try again, write the text yourself, or send without it.`}
                  </span>
                  {onTranscribeAgain ? (
                    <Button
                      type="button"
                      size="xs"
                      variant="secondary"
                      className="self-start"
                      disabled={sending}
                      onClick={onTranscribeAgain}
                    >
                      {gt`Turn into text again`}
                    </Button>
                  ) : null}
                </div>
              ) : null}
              {transcription === "done" && !initialTranscript && !typed ? (
                <p className="text-muted-foreground text-xs">{gt`No speech detected`}</p>
              ) : null}
              {segments.length > 0 ? (
                <p className="text-muted-foreground text-xs">
                  {gt`Click a sentence to jump to that moment.`}
                </p>
              ) : null}
              {segments.length > 0 ? (
                <div className="flex max-h-32 flex-col gap-1 overflow-y-auto rounded-lg border border-border p-2">
                  {segments.map((seg) => (
                    <button
                      key={seg.id}
                      type="button"
                      onClick={() => seekTo(seg.t0Ms)}
                      className="rounded px-1.5 py-1 text-left text-xs hover:bg-muted"
                    >
                      <span className="mr-1.5 font-mono text-muted-foreground">
                        [{formatScreenTimestamp(seg.t0Ms)}]
                      </span>
                      <span data-joca-sem-traducao>{seg.texto}</span>
                    </button>
                  ))}
                </div>
              ) : null}
              <Textarea
                rows={3}
                value={transcript}
                placeholder={gt`Transcript`}
                aria-label={gt`Transcript`}
                onChange={(event) =>
                  setTyped(editScreenText(typed, event.target.value, words, cut))
                }
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium">{gt`Preparation for this recording`}</span>
              <Select
                value={policy}
                onValueChange={(value) => {
                  if (value) setPolicy(value);
                }}
              >
                <SelectTrigger size="sm" className="w-60">
                  <SelectValue>{policyTexts.labels[policy]}</SelectValue>
                </SelectTrigger>
                <SelectPopup align="end" alignItemWithTrigger={false}>
                  {SCREEN_POLICIES.map((value) => (
                    <SelectItem key={value} value={value}>
                      {policyTexts.labels[value]}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
              <p className="w-full text-muted-foreground text-xs">{policyTexts.leaves[policy]}</p>
            </div>
          </div>
        </DialogPanel>

        <DialogFooter>
          <Button type="button" variant="ghost" disabled={sending} onClick={onDelete}>
            <Trash2Icon aria-hidden className="size-4" />
            {gt`Delete`}
          </Button>
          {sending ? (
            <>
              {onCancelSending ? (
                <Button type="button" variant="ghost" onClick={onCancelSending}>
                  {gt`Cancel sending`}
                </Button>
              ) : null}
              {onHide ? (
                <Button type="button" variant="secondary" onClick={onHide}>
                  {gt`Continue in the background`}
                </Button>
              ) : null}
            </>
          ) : onKeep ? (
            <Button
              type="button"
              variant="secondary"
              onClick={() =>
                onKeep({
                  trimStartMs,
                  trimEndMs: cutEndMs,
                  policy,
                  editedTranscript: typed ? transcript : null,
                })
              }
            >
              <ClockIcon aria-hidden className="size-4" />
              {gt`Keep for later`}
            </Button>
          ) : null}
          <Button
            type="button"
            variant="default"
            disabled={sending || waitingForWords}
            onClick={send}
          >
            {sending ? (
              <Loader2Icon aria-hidden className="size-4 animate-spin" />
            ) : (
              <SendIcon aria-hidden className="size-4" />
            )}
            {sending
              ? gt`Preparing recording...`
              : voiceFailed
                ? gt`Send without text`
                : sendError
                  ? gt`Try again`
                  : gt`Send`}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
