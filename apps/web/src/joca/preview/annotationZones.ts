// Joca Studio T3 — A3: each drawn zone reaches the chat as its own annotation (crop + comment).
// The desktop overlay sends one payload with `zones`; this splits it into ordinary annotations,
// so the composer, the context records and the server keep handling them as the T3 does.
import type {
  PreviewAnnotationPayload,
  PreviewAnnotationRect,
  PreviewAnnotationSubmissionResult,
} from "@t3tools/contracts";
import { getMessages, msg } from "gt-react";

import type { ComposerImageAttachment, ComposerThreadTarget } from "~/composerDraftStore";
import { stackedThreadToast, toastManager } from "~/components/ui/toast";
import { capturePreviewAnnotationScreenshot } from "~/lib/previewAnnotation";

const centerInside = (rect: PreviewAnnotationRect, zone: PreviewAnnotationRect): boolean => {
  const x = rect.x + rect.width / 2;
  const y = rect.y + rect.height / 2;
  return x >= zone.x && x <= zone.x + zone.width && y >= zone.y && y <= zone.y + zone.height;
};

export interface SplitPreviewAnnotation {
  /** Attached before the primary one, in zone order. */
  readonly extras: ReadonlyArray<PreviewAnnotationSubmissionResult>;
  /** Goes through the T3's own attach/send path. */
  readonly primary: PreviewAnnotationSubmissionResult;
  /** A direct send carries one annotation; several zones are attached and sent by the user. */
  readonly sendDowngraded: boolean;
}

// The parts that came from a zone: their missing crops are reported once, by the zones' own notice.
const zoneParts = new WeakSet<PreviewAnnotationSubmissionResult>();

export function splitPreviewAnnotationZones(
  result: PreviewAnnotationSubmissionResult,
): SplitPreviewAnnotation {
  const { zones = [], ...base } = result.annotation;
  if (zones.length === 0)
    return { extras: [], primary: { ...result, annotation: base }, sendDowngraded: false };

  const claimedElements = new Set<string>();
  const claimedRegions = new Set<string>();
  const zoneTargets = zones.map((zone) => {
    const elements = base.elements.filter(
      (target) => !claimedElements.has(target.id) && centerInside(target.rect, zone.rect),
    );
    const regions = base.regions.filter(
      (target) => !claimedRegions.has(target.id) && centerInside(target.rect, zone.rect),
    );
    for (const target of elements) claimedElements.add(target.id);
    for (const target of regions) claimedRegions.add(target.id);
    return { zone, elements, regions };
  });

  const restElements = base.elements.filter((target) => !claimedElements.has(target.id));
  const restRegions = base.regions.filter((target) => !claimedRegions.has(target.id));
  const restHasTargets =
    restElements.length > 0 || restRegions.length > 0 || base.strokes.length > 0;
  const generalComment = base.comment.trim();
  // With nothing else annotated, the editor's own comment belongs to the zones left without one.
  const fillsZones =
    !restHasTargets && zones.some((zone) => zone.comment.trim() === "") && generalComment !== "";

  const parts: PreviewAnnotationSubmissionResult[] = zoneTargets.map(
    ({ zone, elements, regions }, index) => {
      const elementIds = new Set(elements.map((target) => target.id));
      const annotation: PreviewAnnotationPayload = {
        ...base,
        id: `${base.id}-zone-${index + 1}`,
        comment: zone.comment.trim() || (fillsZones ? generalComment : ""),
        elements,
        regions,
        strokes: [],
        styleChanges: base.styleChanges.filter((change) => elementIds.has(change.targetId)),
        screenshot: zone.screenshot,
      };
      return zone.screenshot === null
        ? { annotation, submission: result.submission, screenshotFailed: true }
        : { annotation, submission: result.submission };
    },
  );

  if (restHasTargets || (generalComment !== "" && !fillsZones)) {
    const restElementIds = new Set(restElements.map((target) => target.id));
    parts.push({
      ...result,
      annotation: {
        ...base,
        elements: restElements,
        regions: restRegions,
        styleChanges: base.styleChanges.filter((change) => restElementIds.has(change.targetId)),
        screenshot: restHasTargets ? base.screenshot : null,
      },
    });
  }

  const sendDowngraded = parts.length > 1 && result.submission === "send";
  const settled = (
    sendDowngraded
      ? parts.map((part): PreviewAnnotationSubmissionResult => ({ ...part, submission: "attach" }))
      : parts
  ).map((part, index) => {
    if (index < zones.length) zoneParts.add(part);
    return part;
  });
  return {
    extras: settled.slice(0, -1),
    primary: settled.at(-1) ?? { ...result, annotation: base },
    sendDowngraded,
  };
}

/**
 * Adds the zones before the primary one, the same way PreviewView adds a picked annotation, and
 * returns the primary for PreviewView. A zone primary without its crop counts in the zones' notice
 * and comes back unflagged, so the user sees one error, not two (M5).
 */
export function attachPreviewAnnotationZones(
  split: SplitPreviewAnnotation,
  input: {
    readonly threadRef: ComposerThreadTarget;
    readonly addPreviewAnnotation: (
      threadRef: ComposerThreadTarget,
      annotation: PreviewAnnotationPayload,
    ) => void;
    readonly addImage: (threadRef: ComposerThreadTarget, image: ComposerImageAttachment) => void;
  },
): PreviewAnnotationSubmissionResult {
  let dropped = 0;
  let primary = split.primary;
  if (zoneParts.has(primary) && primary.screenshotFailed) {
    dropped += 1;
    const { screenshotFailed: _reported, ...rest } = primary;
    primary = rest;
  }
  for (const { annotation: picked, screenshotFailed = false } of split.extras) {
    const capture = capturePreviewAnnotationScreenshot(picked);
    if (screenshotFailed || capture.status === "failed") dropped += 1;
    const annotation = capture.status === "failed" ? { ...picked, screenshot: null } : picked;
    input.addPreviewAnnotation(input.threadRef, annotation);
    if (capture.status === "captured" && annotation.screenshot) {
      input.addImage(input.threadRef, {
        type: "image",
        id: annotation.id,
        name: capture.file.name,
        mimeType: capture.file.type,
        sizeBytes: capture.file.size,
        previewUrl: annotation.screenshot.dataUrl,
        file: capture.file,
      });
    }
  }
  if (dropped > 0 || split.sendDowngraded) void notifyZones(dropped > 0, split.sendDowngraded);
  return primary;
}

async function notifyZones(dropped: boolean, sendDowngraded: boolean): Promise<void> {
  const m = await getMessages();
  if (dropped) {
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title: m(msg("Could not capture every zone")),
        description: m(msg("Zones outside the visible page were kept without a screenshot.")),
      }),
    );
  }
  if (sendDowngraded) {
    toastManager.add(
      stackedThreadToast({
        type: "info",
        title: m(msg("Zones attached")),
        description: m(
          msg("Each zone is attached with its own screenshot. Send the message to share them."),
        ),
      }),
    );
  }
}
