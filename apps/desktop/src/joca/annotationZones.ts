// Joca Studio T3 — A3: one crop and one comment per drawn zone in the preview annotation overlay.
// The overlay (PickPreload.ts) draws zones here; Manager.ts crops each zone from the same capture.
import type {
  PreviewAnnotationRect,
  PreviewAnnotationScreenshot,
  PreviewAnnotationSubmissionResult,
  PreviewAnnotationZone,
} from "@t3tools/contracts";

const OVERLAY_ATTRIBUTE = "data-t3code-annotation-ui";
const ZONE_Z_INDEX = 5;
const INPUT_WIDTH = 240;
const INPUT_GAP = 6;
const VIEWPORT_MARGIN = 8;

export interface AnnotationZoneLayer {
  readonly add: (rect: PreviewAnnotationRect) => void;
  readonly removeAt: (x: number, y: number) => boolean;
  readonly count: () => number;
  readonly isInput: (node: Element | null) => boolean;
  readonly hideInputs: () => void;
  readonly snapshot: () => PreviewAnnotationZone[];
}

interface ZoneEntry {
  readonly id: string;
  readonly rect: PreviewAnnotationRect;
  readonly frame: HTMLDivElement;
  readonly badge: HTMLDivElement;
  readonly input: HTMLTextAreaElement;
}

const contains = (rect: PreviewAnnotationRect, x: number, y: number): boolean =>
  x >= rect.x && x <= rect.x + rect.width && y >= rect.y && y <= rect.y + rect.height;

export function createAnnotationZoneLayer(
  root: HTMLElement,
  nextId: (prefix: string) => string,
): AnnotationZoneLayer {
  const zones: ZoneEntry[] = [];

  const renumber = (): void => {
    zones.forEach((zone, index) => {
      zone.badge.textContent = String(index + 1);
      zone.input.placeholder = `Comment for zone ${index + 1}…`;
      zone.input.setAttribute("aria-label", `Comment for zone ${index + 1}`);
    });
  };

  const add = (rect: PreviewAnnotationRect): void => {
    const frame = document.createElement("div");
    frame.setAttribute(OVERLAY_ATTRIBUTE, "");
    frame.style.cssText = [
      "position:fixed",
      "pointer-events:none",
      "box-sizing:border-box",
      "border:2px dashed var(--t3-primary, #2563eb)",
      "border-radius:3px",
      `z-index:${ZONE_Z_INDEX}`,
      `transform:translate(${rect.x}px, ${rect.y}px)`,
      `width:${rect.width}px`,
      `height:${rect.height}px`,
    ].join(";");

    // Badge and input sit outside the zone so neither ends up in its crop.
    const badge = document.createElement("div");
    badge.setAttribute(OVERLAY_ATTRIBUTE, "");
    badge.style.cssText = [
      "position:fixed",
      "pointer-events:none",
      "min-width:18px",
      "height:18px",
      "padding:0 5px",
      "box-sizing:border-box",
      "border-radius:9px",
      "background:var(--t3-primary, #2563eb)",
      "color:var(--t3-primary-foreground, #fff)",
      "font:600 11px/18px var(--t3-font-sans, system-ui, sans-serif)",
      "text-align:center",
      `z-index:${ZONE_Z_INDEX}`,
      `left:${Math.max(2, rect.x - 20)}px`,
      `top:${Math.max(2, rect.y - 20)}px`,
    ].join(";");

    const input = document.createElement("textarea");
    input.setAttribute(OVERLAY_ATTRIBUTE, "");
    input.setAttribute("dir", "auto");
    input.rows = 2;
    const inputHeight = 52;
    const below = rect.y + rect.height + INPUT_GAP;
    const top =
      below + inputHeight <= window.innerHeight - VIEWPORT_MARGIN
        ? below
        : Math.max(VIEWPORT_MARGIN, rect.y - INPUT_GAP - inputHeight);
    const left = Math.min(
      Math.max(VIEWPORT_MARGIN, rect.x),
      Math.max(VIEWPORT_MARGIN, window.innerWidth - INPUT_WIDTH - VIEWPORT_MARGIN),
    );
    input.style.cssText = [
      "position:fixed",
      "pointer-events:auto",
      "box-sizing:border-box",
      `width:${INPUT_WIDTH}px`,
      `height:${inputHeight}px`,
      "resize:none",
      "padding:6px 8px",
      "border:1px solid var(--t3-border, rgba(127,127,127,0.4))",
      "border-radius:8px",
      "background:var(--t3-popover, #fff)",
      "color:var(--t3-popover-foreground, #111)",
      "font:13px/18px var(--t3-font-sans, system-ui, sans-serif)",
      "outline:none",
      "box-shadow:0 4px 16px rgba(0,0,0,0.18)",
      `z-index:${ZONE_Z_INDEX + 1}`,
      `left:${left}px`,
      `top:${top}px`,
    ].join(";");

    root.append(frame, badge, input);
    zones.push({ id: nextId("zone"), rect, frame, badge, input });
    renumber();
    // The overlay focuses its main comment in a zero-delay timer after this; focus the zone after it.
    window.setTimeout(() => window.setTimeout(() => input.focus({ preventScroll: true }), 0), 0);
  };

  const removeAt = (x: number, y: number): boolean => {
    const index = zones.findLastIndex((zone) => contains(zone.rect, x, y));
    if (index < 0) return false;
    const [removed] = zones.splice(index, 1);
    removed?.frame.remove();
    removed?.badge.remove();
    removed?.input.remove();
    renumber();
    return true;
  };

  return {
    add,
    removeAt,
    count: () => zones.length,
    isInput: (node) => node !== null && zones.some((zone) => zone.input === node),
    hideInputs: () => {
      for (const zone of zones) {
        zone.input.style.display = "none";
        zone.badge.style.display = "none";
      }
    },
    snapshot: () =>
      zones.map((zone) => ({
        id: zone.id,
        rect: { ...zone.rect },
        comment: zone.input.value.trim(),
        screenshot: null,
      })),
  };
}

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

/** Main process: keeps only well-formed zones from the guest payload, without screenshots. */
export function readAnnotationZones(payload: unknown): PreviewAnnotationZone[] {
  if (typeof payload !== "object" || payload === null) return [];
  const zones = (payload as Record<string, unknown>)["zones"];
  if (!Array.isArray(zones)) return [];
  return zones.flatMap((entry): PreviewAnnotationZone[] => {
    if (typeof entry !== "object" || entry === null) return [];
    const zone = entry as Record<string, unknown>;
    const rect = zone["rect"] as Record<string, unknown> | null | undefined;
    if (typeof zone["id"] !== "string" || typeof zone["comment"] !== "string") return [];
    if (typeof rect !== "object" || rect === null) return [];
    const { x, y, width, height } = rect;
    if (!isFiniteNumber(x) || !isFiniteNumber(y) || !isFiniteNumber(width)) return [];
    if (!isFiniteNumber(height) || width <= 0 || height <= 0) return [];
    return [
      { id: zone["id"], rect: { x, y, width, height }, comment: zone["comment"], screenshot: null },
    ];
  });
}

/** Main process: crops every zone from the capture with the caller's crop function. */
export function cropAnnotationZones(
  zones: ReadonlyArray<PreviewAnnotationZone>,
  crop: (rect: PreviewAnnotationRect) => PreviewAnnotationScreenshot | null,
): PreviewAnnotationZone[] {
  return zones.map((zone) => ({ ...zone, screenshot: crop(zone.rect) }));
}

/** Main process: the guest's raw zones never pass through; only the normalized, cropped ones. */
export function withAnnotationZones(
  result: PreviewAnnotationSubmissionResult,
  zones: ReadonlyArray<PreviewAnnotationZone>,
): PreviewAnnotationSubmissionResult {
  const annotation = { ...result.annotation };
  delete annotation.zones;
  if (zones.length > 0) annotation.zones = [...zones];
  return { ...result, annotation };
}
