import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";
import {
  createChatCanvasStore,
  resolveChatCanvasModel,
  type ChatCanvasMeasurements,
} from "./canvasStore";

const threadRef = {
  environmentId: EnvironmentId.make("environment-1"),
  threadId: ThreadId.make("thread-1"),
};
const measurements = (width: number, height = 900): ChatCanvasMeasurements => ({
  width,
  height,
  padding: 48,
  maxChatWidth: 768,
  maxHtmlPreviewWidth: 768,
  minChatWidth: 640,
  detailsCardWidth: 280,
  composerHeight: 180,
  timelineGutter: 0,
  findBar: null,
});

describe("chat canvas model", () => {
  it("shows the details card inline only where the canvas fits it beside the chat", () => {
    const resolve = (width: number, narrowestWidth = width) =>
      resolveChatCanvasModel({
        measurements: { ...measurements(width), narrowestWidth },
        detailsCardMeasurement: null,
        threadRef,
        preview: null,
        detailsCardInlineOpen: true,
      }).detailsCardMode;
    expect(resolve(1400)).toBe("inline");
    expect(resolve(900)).toBe("popover");
    expect(resolve(1400, 900)).toBe("popover");
  });

  it("gives a closed card the presentation it opens in beside a dragged preview", () => {
    const resolve = (detailsCardInlineOpen: boolean, fullContentHeight: number | null = 400) =>
      resolveChatCanvasModel({
        measurements: measurements(1100, 300),
        detailsCardMeasurement:
          fullContentHeight === null ? null : { threadRef, width: 280, fullContentHeight },
        threadRef,
        preview: {
          key: "browser:one",
          width: 320,
          position: { x: 760, y: 150 },
          source: { width: 1600, height: 1000 },
        },
        detailsCardInlineOpen,
      });
    const closed = resolve(false);
    expect(resolve(true).detailsCardMode).toBe("popover");
    expect(closed.detailsCardMode).toBe("popover");
    // A card that has never measured is assumed to fill its column until it does.
    expect(resolve(false, null).detailsCardMode).toBe("popover");
    // A closed card still leaves the chat lane and the preview where they were.
    expect(closed.layout).toEqual(resolve(false, 0).layout);
  });

  // The chat stays centred, so the card is inline only where it fits beside it.
  it("never shows the inline card over the chat", () => {
    const resolve = (width: number, maxChatWidth = 736, previewX: number | null = null) =>
      resolveChatCanvasModel({
        measurements: { ...measurements(width), maxChatWidth, maxHtmlPreviewWidth: maxChatWidth },
        detailsCardMeasurement: null,
        threadRef,
        preview:
          previewX === null
            ? null
            : {
                key: "browser:one",
                width: 240,
                position: { x: previewX, y: 200 },
                source: { width: 1600, height: 1000 },
              },
        detailsCardInlineOpen: true,
      });
    for (let width = 900; width <= 1700; width++) {
      const { detailsCardPlacement: card, layout } = resolve(width);
      if (card) expect(card.x).toBeGreaterThan(layout.chat.left + layout.chat.width);
    }
    expect(resolve(1319).detailsCardMode).toBe("popover");
    expect(resolve(1344).detailsCardMode).toBe("inline");
    // A full-width chat leaves no room beside it.
    expect(resolve(1800, 1704).detailsCardMode).toBe("popover");
    // A player that pushes the chat under the card takes the card off the canvas.
    const pushed = resolve(1400, 736, 200);
    expect(pushed.layout.chat.left + pushed.layout.chat.width).toBeGreaterThan(1400 - 292);
    expect(pushed.detailsCardMode).toBe("popover");
  });

  // JOCA: the details card floats over the chat, so a panel transition keeps no lane for it.
  it("never moves the chat for the open card while a panel transition runs or ends", () => {
    for (const maxChatWidth of [736, 1152]) {
      for (const [from, to] of [
        [1100, 996],
        [996, 1100],
        [1116, 576],
        [576, 1116],
        [1450, 910],
        [944, 1200],
      ] as const) {
        for (let width = Math.min(from, to); width <= Math.max(from, to); width += 4) {
          const layout = (detailsCardInlineOpen: boolean, narrowestWidth?: number) =>
            resolveChatCanvasModel({
              measurements: {
                ...measurements(width),
                maxChatWidth,
                maxHtmlPreviewWidth: 1152,
                ...(narrowestWidth !== undefined && { narrowestWidth }),
              },
              detailsCardMeasurement: null,
              threadRef,
              preview: null,
              detailsCardInlineOpen,
            }).layout;
          const withoutCard = layout(false).chat;
          expect(layout(true, Math.min(from, to)).chat).toEqual(withoutCard);
          expect(layout(true).chat).toEqual(withoutCard);
        }
      }
    }
  });

  it("keeps state identity when a measurement repeats", () => {
    const store = createChatCanvasStore();
    store.getState().setMeasurements(measurements(1400), false);
    const before = store.getState();
    store.getState().setMeasurements(measurements(1400), false);
    store.getState().measureDetailsCard({ threadRef, width: 280, fullContentHeight: 300 });
    const measured = store.getState();
    store.getState().measureDetailsCard({ threadRef, width: 280, fullContentHeight: 300 });
    expect(measured.measurements).toBe(before.measurements);
    expect(store.getState()).toBe(measured);
    store.getState().setMeasurements({ ...measurements(1400), narrowestWidth: 900 }, false);
    expect(store.getState().measurements.narrowestWidth).toBe(900);
    expect(store.getState()).not.toBe(measured);
  });
});
