/**
 * Global mouse position and click tracker running on the clock of the video being recorded.
 * Polls cursor at 25 Hz and reads left/right button edges + foreground app/window on Windows
 * using the existing `WindowsForeground` FFI bindings.
 */
// oxlint-disable effecttsgo/global-timers -- 25 Hz cursor polling runs at the native Electron boundary
// oxlint-disable effecttsgo/node-builtin-import -- parses process image basename for app name
// oxlint-disable effecttsgo/global-date -- the wall clock is the one the page and this process share
import * as NodePath from "node:path";

import type {
  JocaScreenBounds,
  JocaScreenMouseClick,
  JocaScreenMouseSample,
  JocaScreenTimeline,
} from "@t3tools/contracts";
import { createJocaScreenClock, projectPointToRegion } from "@t3tools/shared/jocaEcraClock";

import type { WindowsForegroundApi } from "../../electron/WindowsForeground.ts";

const SAMPLE_INTERVAL_MS = 40; // 25 Hz
// The click on Stop, Send or Pause belongs to recording, not to what is being shown.
const CONTROL_CLICK_MS = 800;
/** A press that travels further than this is a drag, such as selecting text. */
const DRAG_PX = 8;
const VK_LBUTTON = 0x01;
const VK_RBUTTON = 0x02;

/** The region, widened to the shape of the picture when a resized window leaves bars around it. */
function letterbox(
  region: JocaScreenBounds,
  outputWidth: number,
  outputHeight: number,
): JocaScreenBounds {
  const scale = Math.min(outputWidth / region.width, outputHeight / region.height);
  const width = outputWidth / scale;
  const height = outputHeight / scale;
  return {
    x: region.x - (width - region.width) / 2,
    y: region.y - (height - region.height) / 2,
    width,
    height,
  };
}

export interface ScreenMouseTracker {
  /** Counting starts at the video's first moment, given in milliseconds since 1970. */
  readonly begin: (atEpochMs?: number) => void;
  /** Nothing counts from here on; the recorder may still take a while to hand over the video. */
  readonly end: () => void;
  readonly pause: () => number;
  readonly resume: () => number;
  readonly elapsedMs: () => number;
  /** Notes this moment of the video, with where the mouse is. Nothing while paused or ended. */
  readonly mark: () => void;
  readonly stop: () => JocaScreenTimeline;
}

export function startScreenMouseTracker(input: {
  /** The mouse on the whole desktop. */
  readonly cursor: () => { readonly x: number; readonly y: number };
  /** Buttons and the program in front, which only Windows tells. */
  readonly windows: Promise<
    Pick<
      WindowsForegroundApi,
      | "getForegroundWindow"
      | "getProcessImagePath"
      | "getWindowText"
      | "getWindowThreadAndProcessId"
      | "isKeyDown"
    >
  > | null;
  /** Read at every sample. `null`: nobody knows where the picture is on the screen. */
  readonly region: () => JocaScreenBounds | null;
  /** The recorded window: no other program in front of it lends its name to the recording. */
  readonly windowHandle?: bigint | undefined;
  readonly outputWidth: number;
  readonly outputHeight: number;
  readonly initialAppName?: string;
  readonly initialWindowTitle?: string;
  readonly onSample?: (sample: JocaScreenMouseSample) => void;
  readonly onClick?: (click: JocaScreenMouseClick) => void;
}): ScreenMouseTracker {
  const clock = createJocaScreenClock();
  let ended = false;
  let diskWorks = true;
  // A full disk must not stop the recording: the mouse stays in memory and is saved at the end.
  const save = (write: () => void) => {
    if (!diskWorks) return;
    try {
      write();
    } catch {
      diskWorks = false;
    }
  };

  const samples: Array<JocaScreenMouseSample> = [];
  const clicks: Array<JocaScreenMouseClick> = [];
  let winApi: Awaited<NonNullable<typeof input.windows>> | null = null;
  let prevLeftDown = false;
  let prevRightDown = false;
  let pressed: {
    readonly click: JocaScreenMouseClick;
    readonly at: { readonly x: number; readonly y: number };
    dragged: boolean;
  } | null = null;
  let lastAppName = input.initialAppName ?? "";
  let lastWindowTitle = input.initialWindowTitle ?? "";

  void input.windows
    ?.then((api) => {
      winApi = api;
    })
    .catch(() => undefined);

  const readForegroundInfo = (): { readonly app: string; readonly windowTitle: string } | null => {
    if (!winApi) return null;
    try {
      const hwnd = winApi.getForegroundWindow();
      if (hwnd === 0n || (input.windowHandle ?? hwnd) !== hwnd) return null;
      const title = winApi.getWindowText(hwnd).trim();
      const { processId } = winApi.getWindowThreadAndProcessId(hwnd);
      const imagePath = processId > 0 ? winApi.getProcessImagePath(processId) : "";
      const app = imagePath ? NodePath.basename(imagePath, NodePath.extname(imagePath)) : "";
      if (app) lastAppName = app;
      if (title) lastWindowTitle = title;
      return { app, windowTitle: title };
    } catch {
      return null;
    }
  };

  const locate = () => {
    const pt = input.cursor();
    const region = input.region();
    const inside =
      region === null ||
      (pt.x >= region.x &&
        pt.y >= region.y &&
        pt.x <= region.x + region.width &&
        pt.y <= region.y + region.height);
    const projected =
      region &&
      projectPointToRegion(
        pt.x,
        pt.y,
        letterbox(region, input.outputWidth, input.outputHeight),
        input.outputWidth,
        input.outputHeight,
      );
    return { point: pt, inside, projected };
  };

  const elementOf = (fg: ReturnType<typeof readForegroundInfo>) =>
    fg && (fg.app || fg.windowTitle)
      ? {
          app: fg.app || null,
          windowTitle: fg.windowTitle || null,
          role: "window",
          text: fg.windowTitle || fg.app || null,
        }
      : null;

  const addClick = (click: JocaScreenMouseClick) => {
    clicks.push(click);
    save(() => input.onClick?.(click));
  };

  /** The button is up, or nobody is watching it any more. A drag then says when it ended. */
  const letGo = () => {
    const drag = pressed?.dragged ? pressed.click : null;
    pressed = null;
    const index = drag ? clicks.indexOf(drag) : -1;
    if (index < 0) return;
    const ended = { ...clicks[index]!, upMs: clock.now() };
    clicks[index] = ended;
    save(() => input.onClick?.(ended));
  };

  let tickCount = 0;
  const timer = setInterval(() => {
    if (ended || !clock.isStarted() || clock.isPaused()) return;
    const tMs = clock.now();
    const { point, inside, projected } = locate();

    const leftDown = winApi ? winApi.isKeyDown(VK_LBUTTON) : false;
    const rightDown = winApi ? winApi.isKeyDown(VK_RBUTTON) : false;
    const leftEdge = leftDown && !prevLeftDown;
    const rightEdge = rightDown && !prevRightDown;
    prevLeftDown = leftDown;
    prevRightDown = rightDown;

    tickCount += 1;
    // Query foreground title on clicks and periodically (~2 Hz) to stay lightweight.
    const fg = leftEdge || rightEdge || tickCount % 12 === 0 ? readForegroundInfo() : null;
    const element = elementOf(fg);

    // With no place on the picture there is no sample, and a click counts only by its time.
    if (projected) {
      const sample: JocaScreenMouseSample = {
        tMs,
        x: projected.x,
        y: projected.y,
        ...(element ? { element } : {}),
      };
      samples.push(sample);
      save(() => input.onSample?.(sample));
    }

    if (pressed) {
      pressed.dragged ||= Math.hypot(point.x - pressed.at.x, point.y - pressed.at.y) > DRAG_PX;
      if (!leftDown) letGo();
    }

    if ((leftEdge || rightEdge) && inside) {
      const click: JocaScreenMouseClick = {
        tMs,
        x: projected?.x ?? 0,
        y: projected?.y ?? 0,
        button: leftEdge ? "left" : "right",
        ...(element ? { element } : {}),
      };
      addClick(click);
      if (leftEdge) pressed = { click, at: point, dragged: false };
    }
  }, SAMPLE_INTERVAL_MS);

  const dropControlClick = () => {
    const index = clicks.findLastIndex((c) => !c.mark);
    const last = clicks[index];
    if (last && clock.now() - last.tMs <= CONTROL_CLICK_MS) clicks.splice(index, 1);
  };

  return {
    begin(atEpochMs) {
      if (!clock.isStarted())
        clock.start(
          atEpochMs === undefined ? undefined : performance.now() - (Date.now() - atEpochMs),
        );
    },
    end() {
      if (ended) return;
      ended = true;
      if (!clock.isPaused()) {
        dropControlClick();
        letGo();
      }
      clock.pause();
    },
    pause() {
      if (!clock.isPaused()) {
        dropControlClick();
        letGo();
      }
      return clock.pause();
    },
    resume() {
      // A button still held down is the one that pressed Resume.
      prevLeftDown = true;
      prevRightDown = true;
      return clock.resume();
    },
    elapsedMs() {
      return clock.now();
    },
    mark() {
      if (ended || !clock.isStarted() || clock.isPaused()) return;
      const { projected } = locate();
      const element = elementOf(readForegroundInfo());
      addClick({
        tMs: clock.now(),
        x: projected?.x ?? 0,
        y: projected?.y ?? 0,
        mark: true,
        ...(element ? { element } : {}),
      });
    },
    stop() {
      clearInterval(timer);
      const durationMs = clock.now();
      return {
        width: input.outputWidth,
        height: input.outputHeight,
        durationMs,
        ...(lastAppName ? { appName: lastAppName } : {}),
        ...(lastWindowTitle ? { windowTitle: lastWindowTitle } : {}),
        samples,
        clicks,
      };
    },
  };
}
