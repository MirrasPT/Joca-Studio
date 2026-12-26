import type { JocaMessageExtrasProps } from "@t3tools/client-runtime/state/joca-compositor";
import type { AssetResource } from "@t3tools/contracts";
import { formatScreenTimestamp } from "@t3tools/shared/jocaEcraClock";
import { useGT } from "gt-react";
import { PlayIcon } from "lucide-react";
import { useRef } from "react";

import { useAssetUrlState } from "~/assets/assetUrls";
import { useMessageScreenRecording } from "../ecra/estado";
import type { JocaMessagePiece } from "./tipos";

function VideoNaMensagem({ environmentId, threadId, messageId, role }: JocaMessageExtrasProps) {
  const gt = useGT();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const record = useMessageScreenRecording(environmentId, threadId, messageId);
  const message = role === "user" ? (record?.message ?? null) : null;
  const videoAttachmentId =
    message?.gravacao.videoAttachmentId ?? record?.videoAttachmentId ?? null;
  const resource: AssetResource | null = videoAttachmentId
    ? {
        _tag: "attachment",
        attachmentId: videoAttachmentId,
        mimeType: message?.mensagemChat.videoAnexo.mimeType ?? "video/mp4",
        disposition: "inline",
      }
    : null;
  const urlState = useAssetUrlState(environmentId, resource);
  const videoSrc = urlState._tag === "Success" ? urlState.url : null;

  if (!message) return null;

  const seekTo = (ms: number) => {
    const el = videoRef.current;
    if (!el) return;
    el.currentTime = Math.max(0, ms / 1000);
    void el.play().catch(() => undefined);
  };

  const viaLabel =
    message.via === "gemini"
      ? gt`Prepared with Gemini`
      : message.via === "antigravity"
        ? gt`Prepared with Antigravity`
        : gt`Prepared on this computer`;

  return (
    <div className="mt-2 flex flex-col gap-2.5 rounded-lg border border-border bg-muted/25 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <span className="font-medium text-foreground">
          {gt`Screen recording`} · {formatScreenTimestamp(message.gravacao.duracaoMs)}
        </span>
        <span>{viaLabel}</span>
      </div>

      {videoSrc ? (
        <video
          ref={videoRef}
          src={videoSrc}
          controls
          playsInline
          preload="metadata"
          className="aspect-video max-h-72 w-full rounded-md bg-black object-contain"
        />
      ) : null}

      {message.transcricao.segmentos.length > 0 ? (
        <div className="flex flex-col gap-1">
          <span className="text-2xs text-muted-foreground">
            {gt`Click a sentence to jump to that moment.`}
          </span>
          <div className="flex max-h-44 flex-col gap-1 overflow-y-auto">
            {message.transcricao.segmentos.map((seg) => (
              <button
                key={seg.id}
                type="button"
                onClick={() => seekTo(seg.t0Ms)}
                className="flex items-start gap-2 rounded px-1.5 py-1 text-left text-xs transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
              >
                <span className="mt-0.5 inline-flex shrink-0 items-center gap-1 font-mono text-2xs text-primary">
                  <PlayIcon aria-hidden className="size-2.5 fill-current" />
                  {formatScreenTimestamp(seg.t0Ms)}
                </span>
                <span data-joca-sem-traducao className="text-foreground">
                  {seg.texto}
                </span>
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {message.momentos.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5 pt-1">
          <span className="mr-1 text-2xs text-muted-foreground">{gt`Key moments`}:</span>
          {message.momentos.map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => seekTo(m.timestampMs)}
              className="rounded border border-border bg-background px-2 py-0.5 font-mono text-2xs text-foreground transition-colors hover:border-primary"
              aria-label={m.descricao}
            >
              {m.timestampLabel}
              {m.palavraDeitica ? ` · ${m.palavraDeitica}` : ""}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export const piece: JocaMessagePiece = {
  Extras: VideoNaMensagem,
};
