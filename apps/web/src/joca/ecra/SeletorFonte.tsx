import type {
  JocaDesktopRecoverableRecording,
  JocaScreenBounds,
  JocaScreenPreparationPolicy,
  JocaScreenSource,
  JocaScreenVideoTool,
  JocaScreenVideoToolInput,
} from "@t3tools/contracts";
import { formatRelativeTimeLabel } from "@t3tools/client-runtime/relative-time";
import { formatScreenTimestamp } from "@t3tools/shared/jocaEcraClock";
import { useGT, useMessages } from "gt-react";
import {
  AppWindowIcon,
  ClapperboardIcon,
  CropIcon,
  MonitorIcon,
  RotateCcwIcon,
  ShieldAlertIcon,
  Trash2Icon,
} from "lucide-react";
import { useEffect, useState } from "react";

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
import { formatBytes } from "~/lib/formatBytes";
import { cn } from "~/lib/utils";
import { VideoToolControls } from "./PecaDeVideo";
import { useScreenPolicyTexts } from "./politica";
import { ponteDoEcra } from "./ponte";

export interface ChosenScreenTarget {
  readonly sourceId: string | null;
  readonly kind: "screen" | "window" | "region";
  readonly label: string;
  readonly displayBounds?: JocaScreenBounds | undefined;
  readonly regionBounds?: JocaScreenBounds | undefined;
  readonly scaleFactor?: number | undefined;
}

interface SeletorFonteProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** The choice that sends something out and that the person has not been told about yet. */
  readonly cloudNotice: Exclude<JocaScreenPreparationPolicy, "local"> | null;
  readonly onAckCloudNotice: (choice: JocaScreenPreparationPolicy) => void;
  readonly videoTool: JocaScreenVideoTool | null;
  readonly onChangeVideoTool: (action: JocaScreenVideoToolInput["action"]) => void;
  readonly drafts: ReadonlyArray<JocaDesktopRecoverableRecording>;
  readonly onChoose: (target: ChosenScreenTarget) => void;
  /** What the button that takes the choice says; recording's by default. */
  readonly confirmLabel?: string | undefined;
  /** Sources that are never offered. */
  readonly hides?: ((source: JocaScreenSource) => boolean) | undefined;
  /** Where screens and areas cannot be cleaned of secrets. */
  readonly windowsOnly?: boolean | undefined;
  readonly onRecoverDraft: (draft: JocaDesktopRecoverableRecording) => void;
  readonly onDiscardDraft: (sessionId: string) => void;
}

export function SeletorFonte({
  open,
  onOpenChange,
  cloudNotice,
  onAckCloudNotice,
  videoTool,
  onChangeVideoTool,
  drafts,
  onChoose,
  onRecoverDraft,
  onDiscardDraft,
  confirmLabel,
  hides,
  windowsOnly = false,
}: SeletorFonteProps) {
  const gt = useGT();
  const m = useMessages();
  const ponte = ponteDoEcra();
  const [tab, setTab] = useState<"screen" | "window">(windowsOnly ? "window" : "screen");
  const [sources, setSources] = useState<ReadonlyArray<JocaScreenSource>>([]);
  const [loadedOpen, setLoadedOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [withoutVideoTool, setWithoutVideoTool] = useState(false);
  const policyTexts = useScreenPolicyTexts();
  const offersVideoTool =
    videoTool !== null &&
    (videoTool.state === "downloading" || (videoTool.state === "missing" && !withoutVideoTool));

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads desktop screen/window sources whenever the picker opens
  useEffect(() => {
    if (!open || !ponte) return;
    let cancelled = false;
    void ponte
      .choose({ mode: "list" })
      .catch(() => ({ sources: [] }))
      .then((listed) => {
        if (cancelled) return;
        setSources(listed.sources);
        setSelectedId(null);
        setLoadedOpen(true);
      });
    return () => {
      cancelled = true;
    };
  }, [open, ponte]);

  const loading = open && ponte !== undefined && !loadedOpen;

  const filteredSources = sources.filter((s) => s.kind === tab && !hides?.(s));
  const activeSource = filteredSources.find((s) => s.id === selectedId) ?? null;
  const screens = sources.filter((s) => s.kind === "screen");
  // Chromium names screens after the system language, and gets the plural wrong: "Ecrãs 2".
  const sourceName = (source: (typeof sources)[number]) =>
    source.kind === "window"
      ? source.name
      : screens.length > 1
        ? gt`Screen ${{ number: screens.indexOf(source) + 1 }}`
        : gt`Screen`;
  const changeTab = (next: "screen" | "window") => {
    setTab(next);
    setSelectedId(null);
  };

  const handlePickRegion = async () => {
    if (!ponte) return;
    onOpenChange(false);
    const res = await ponte.choose({
      mode: "region",
      hint: gt`Drag a rectangle on the screen. Press Esc to cancel.`,
    });
    if (!res.region) return;
    const screenSrc =
      sources.find((s) => s.kind === "screen" && s.displayId === res.region?.displayId) ??
      sources.find((s) => s.kind === "screen");
    onChoose({
      sourceId: screenSrc?.id ?? null,
      kind: "region",
      label: gt`Area`,
      displayBounds: screenSrc?.bounds ?? res.region.bounds,
      regionBounds: res.region.bounds,
      scaleFactor: res.region.scaleFactor,
    });
  };

  const handleStartSelected = () => {
    if (!ponte) {
      onChoose({
        sourceId: null,
        kind: "screen",
        label: gt`Screen`,
      });
      return;
    }
    if (!activeSource) return;
    onChoose({
      sourceId: activeSource.id,
      kind: activeSource.kind,
      label: sourceName(activeSource),
      displayBounds: activeSource.bounds,
      scaleFactor: activeSource.scaleFactor,
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{gt`Choose what to share`}</DialogTitle>
          <DialogDescription>
            {gt`Nothing starts until you pick a screen, window or area.`}
          </DialogDescription>
        </DialogHeader>

        <DialogPanel>
          <div className="flex flex-col gap-4">
            {drafts.length > 0 ? (
              <div className="flex flex-col gap-2 rounded-lg border border-border bg-muted/40 p-3">
                <div className="flex items-center gap-2 font-medium text-sm">
                  <RotateCcwIcon aria-hidden className="size-4 shrink-0" />
                  <span>{gt`Recordings waiting to be sent`}</span>
                </div>
                <p className="text-muted-foreground text-xs">
                  {gt`They stay on this computer until you send or delete them.`}
                </p>
                <div className="flex flex-col gap-1.5">
                  {drafts.map((draft) => (
                    <div
                      key={draft.sessionId}
                      className="flex items-center justify-between gap-2 text-xs"
                    >
                      <span className="min-w-0 truncate text-muted-foreground">
                        {draft.label ? `${draft.label} · ` : ""}
                        {formatScreenTimestamp(draft.durationMs)} · {formatBytes(draft.bytes)} ·{" "}
                        {formatRelativeTimeLabel(draft.updatedAt, m)}
                      </span>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <Button
                          type="button"
                          size="xs"
                          variant="secondary"
                          onClick={() => onRecoverDraft(draft)}
                        >
                          {gt`Open`}
                        </Button>
                        <Button
                          type="button"
                          size="xs"
                          variant="ghost"
                          onClick={() => onDiscardDraft(draft.sessionId)}
                        >
                          <Trash2Icon aria-hidden className="size-3.5" />
                          {gt`Delete`}
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            {cloudNotice ? (
              <div className="flex flex-col gap-2 rounded-lg border border-border bg-muted/40 p-3">
                <div className="flex items-center gap-2 font-medium text-sm">
                  <ShieldAlertIcon aria-hidden className="size-4 shrink-0" />
                  <span>{gt`Where the video goes`}</span>
                </div>
                <p className="text-muted-foreground text-xs leading-relaxed">
                  {policyTexts.leaves[cloudNotice]}
                </p>
                <div className="flex flex-wrap gap-2 pt-1">
                  <Button
                    type="button"
                    size="xs"
                    variant="default"
                    onClick={() => onAckCloudNotice(cloudNotice)}
                  >
                    {cloudNotice === "antigravity"
                      ? gt`Continue with Antigravity`
                      : gt`Continue with Gemini`}
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant="secondary"
                    onClick={() => onAckCloudNotice("local")}
                  >
                    {gt`Use only this computer`}
                  </Button>
                </div>
              </div>
            ) : null}

            {offersVideoTool ? (
              <div className="flex flex-col gap-2 rounded-lg border border-border bg-muted/40 p-3">
                <div className="flex items-center gap-2 font-medium text-sm">
                  <ClapperboardIcon aria-hidden className="size-4 shrink-0" />
                  <span>{gt`One piece is missing to take pictures from the video`}</span>
                </div>
                <p className="text-muted-foreground text-xs leading-relaxed">
                  {gt`FFmpeg, a free program, cuts the video and picks the images of each moment. Without it you can record all the same: the chat gets the whole video and the text, without images.`}
                </p>
                <VideoToolControls
                  tool={videoTool}
                  onChange={onChangeVideoTool}
                  onNotNow={() => setWithoutVideoTool(true)}
                />
              </div>
            ) : null}

            {ponte ? (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    disabled={windowsOnly}
                    variant={tab === "screen" ? "secondary" : "ghost"}
                    onClick={() => changeTab("screen")}
                  >
                    <MonitorIcon aria-hidden className="size-4" />
                    {gt`Screen`}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant={tab === "window" ? "secondary" : "ghost"}
                    onClick={() => changeTab("window")}
                  >
                    <AppWindowIcon aria-hidden className="size-4" />
                    {gt`Window`}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={windowsOnly || cloudNotice !== null}
                    onClick={() => void handlePickRegion()}
                  >
                    <CropIcon aria-hidden className="size-4" />
                    {gt`Area`}
                  </Button>
                </div>

                {loading ? (
                  <p className="py-8 text-center text-muted-foreground text-sm">
                    {gt`Loading screens and windows...`}
                  </p>
                ) : filteredSources.length === 0 ? (
                  <p className="py-8 text-center text-muted-foreground text-sm">
                    {gt`No screens or windows found.`}
                  </p>
                ) : (
                  <div className="grid max-h-72 grid-cols-2 gap-2.5 overflow-y-auto pr-1">
                    {filteredSources.map((src) => {
                      const selected = activeSource?.id === src.id;
                      return (
                        <button
                          key={src.id}
                          type="button"
                          aria-pressed={selected}
                          onClick={() => setSelectedId(src.id)}
                          className={cn(
                            "flex flex-col gap-1.5 rounded-lg border p-2 text-left transition-colors focus-visible:outline-2 focus-visible:outline-ring",
                            selected
                              ? "border-primary bg-muted/50"
                              : "border-border hover:bg-muted/30",
                          )}
                        >
                          {src.thumbnailDataUrl ? (
                            <img
                              src={src.thumbnailDataUrl}
                              alt={sourceName(src)}
                              className="aspect-video w-full rounded bg-black object-contain"
                            />
                          ) : (
                            <div className="flex aspect-video w-full items-center justify-center rounded bg-muted text-muted-foreground">
                              {src.kind === "screen" ? (
                                <MonitorIcon aria-hidden className="size-6" />
                              ) : (
                                <AppWindowIcon aria-hidden className="size-6" />
                              )}
                            </div>
                          )}
                          <span className="truncate font-medium text-xs">{sourceName(src)}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </>
            ) : (
              <p className="text-muted-foreground text-sm">{gt`Share from browser`}</p>
            )}
          </div>
        </DialogPanel>

        <DialogFooter>
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
            {gt`Cancel`}
          </Button>
          <Button
            type="button"
            variant="default"
            disabled={cloudNotice !== null || (ponte !== undefined && !activeSource)}
            onClick={handleStartSelected}
          >
            {confirmLabel ?? gt`Start recording`}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
