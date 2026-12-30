import type { JocaScreenBounds } from "@t3tools/contracts";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import { startScreenMouseTracker } from "./rato.ts";

const desktop = { cursor: { x: 0, y: 0 }, leftDown: false };

beforeEach(() => {
  vi.useFakeTimers();
  desktop.cursor = { x: 0, y: 0 };
  desktop.leftDown = false;
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function track(
  region: () => JocaScreenBounds | null,
  over: Partial<Parameters<typeof startScreenMouseTracker>[0]> = {},
) {
  const tracker = startScreenMouseTracker({
    cursor: () => desktop.cursor,
    windows: Promise.resolve({
      getForegroundWindow: () => 0n,
      getWindowText: () => "",
      getProcessImagePath: () => "",
      getWindowThreadAndProcessId: () => ({ threadId: 0, processId: 0 }),
      isKeyDown: (key: number) => key === 1 && desktop.leftDown,
    }),
    region,
    outputWidth: 800,
    outputHeight: 600,
    ...over,
  });
  await vi.advanceTimersByTimeAsync(0);
  tracker.begin();
  return tracker;
}

async function click() {
  desktop.leftDown = true;
  await vi.advanceTimersByTimeAsync(80);
  desktop.leftDown = false;
  await vi.advanceTimersByTimeAsync(80);
}

it("keeps the mouse on the picture when the window moves and changes size", async () => {
  let window: JocaScreenBounds = { x: 500, y: 300, width: 400, height: 300 };
  const tracker = await track(() => window);
  desktop.cursor = { x: 700, y: 450 };
  await vi.advanceTimersByTimeAsync(200);
  // Moved to another screen and made wider: the picture now has bars above and below.
  window = { x: 2000, y: 100, width: 800, height: 300 };
  desktop.cursor = { x: 2000, y: 100 };
  await vi.advanceTimersByTimeAsync(200);
  const { samples } = tracker.stop();
  expect(samples[0]).toMatchObject({ x: 400, y: 300 });
  expect(samples.at(-1)).toMatchObject({ x: 0, y: 150 });
});

it("counts clicks by their time when nobody knows where the window is", async () => {
  const tracker = await track(() => null);
  await vi.advanceTimersByTimeAsync(1000);
  await click();
  await vi.advanceTimersByTimeAsync(2000);
  const { samples, clicks } = tracker.stop();
  expect(samples).toEqual([]);
  expect(clicks).toHaveLength(1);
  expect(clicks[0]!.tMs).toBeGreaterThanOrEqual(1000);
});

it("leaves out the click that stops the recording", async () => {
  const tracker = await track(() => ({ x: 0, y: 0, width: 800, height: 600 }));
  await vi.advanceTimersByTimeAsync(500);
  await click();
  await vi.advanceTimersByTimeAsync(3000);
  await click();
  tracker.end();
  await vi.advanceTimersByTimeAsync(3000);
  const { clicks, durationMs } = tracker.stop();
  expect(clicks).toHaveLength(1);
  expect(durationMs).toBeLessThan(4000);
});

it("goes on following the mouse when the disk refuses to write", async () => {
  const onSample = vi.fn(() => {
    throw new Error("ENOSPC: no space left on device");
  });
  const tracker = await track(() => ({ x: 0, y: 0, width: 800, height: 600 }), { onSample });
  await vi.advanceTimersByTimeAsync(400);
  expect(onSample).toHaveBeenCalledOnce();
  expect(tracker.stop().samples.length).toBeGreaterThan(5);
});

it("does not name the recording after another program that came to the front", async () => {
  let front = 7n;
  const tracker = await track(() => ({ x: 0, y: 0, width: 800, height: 600 }), {
    windowHandle: 7n,
    initialWindowTitle: "Page",
    windows: Promise.resolve({
      getForegroundWindow: () => front,
      getWindowText: (handle: bigint) => (handle === 7n ? "Page - saved" : "Private"),
      getProcessImagePath: (id: number) => (id === 7 ? "browser.exe" : "bank.exe"),
      getWindowThreadAndProcessId: (handle: bigint) => ({
        threadId: 0,
        processId: Number(handle),
      }),
      isKeyDown: () => false,
    }),
  });
  await vi.advanceTimersByTimeAsync(1000);
  front = 8n;
  await vi.advanceTimersByTimeAsync(1000);
  const timeline = tracker.stop();
  expect(timeline).toMatchObject({ appName: "browser", windowTitle: "Page - saved" });
  expect(JSON.stringify(timeline)).not.toMatch(/Private|bank/);
});

it("counts from the video's first moment when the two clocks are an hour apart", async () => {
  // The computer slept: the wall clock and this process's own clock stopped agreeing.
  const wall = 1_700_000_000_000;
  vi.setSystemTime(wall);
  const elapsed = () => vi.getMockedSystemTime()!.getTime() - wall;
  vi.stubGlobal("performance", { timeOrigin: wall + 3_600_000, now: elapsed });
  const tracker = startScreenMouseTracker({
    cursor: () => desktop.cursor,
    windows: null,
    region: () => ({ x: 0, y: 0, width: 800, height: 600 }),
    outputWidth: 800,
    outputHeight: 600,
  });
  tracker.begin(wall - 500);
  await vi.advanceTimersByTimeAsync(500);
  const { samples, durationMs } = tracker.stop();
  expect(durationMs).toBe(1000);
  expect(samples[0]!.tMs).toBeLessThan(1000);
});

it("notes a marked moment, not while paused, and keeps it through the click on Stop", async () => {
  const tracker = await track(() => ({ x: 0, y: 0, width: 800, height: 600 }));
  desktop.cursor = { x: 200, y: 100 };
  await vi.advanceTimersByTimeAsync(1000);
  tracker.pause();
  tracker.mark();
  tracker.resume();
  await vi.advanceTimersByTimeAsync(200);
  await click();
  tracker.mark();
  tracker.end();
  tracker.mark();
  const { clicks } = tracker.stop();
  expect(clicks).toEqual([expect.objectContaining({ x: 200, y: 100, mark: true })]);
});

it("notes where a drag ended, and nothing more for a plain click", async () => {
  const tracker = await track(() => ({ x: 0, y: 0, width: 800, height: 600 }));
  await vi.advanceTimersByTimeAsync(200);
  await click();
  await vi.advanceTimersByTimeAsync(1000);
  desktop.leftDown = true;
  await vi.advanceTimersByTimeAsync(80);
  desktop.cursor = { x: 300, y: 0 };
  await vi.advanceTimersByTimeAsync(2000);
  desktop.leftDown = false;
  await vi.advanceTimersByTimeAsync(2000);
  const [plain, drag] = tracker.stop().clicks;
  expect(plain).not.toHaveProperty("upMs");
  expect(drag!.upMs! - drag!.tMs).toBeGreaterThanOrEqual(2040);
  expect(drag!.upMs! - drag!.tMs).toBeLessThanOrEqual(2160);
});

it("ends a drag still held when the recording pauses or stops", async () => {
  const tracker = await track(() => ({ x: 0, y: 0, width: 800, height: 600 }));
  const drag = async (to: number) => {
    desktop.leftDown = true;
    await vi.advanceTimersByTimeAsync(80);
    desktop.cursor = { x: to, y: 0 };
    await vi.advanceTimersByTimeAsync(2000);
  };
  await drag(300);
  tracker.pause();
  const pausedAt = tracker.elapsedMs();
  await vi.advanceTimersByTimeAsync(5000);
  desktop.leftDown = false;
  tracker.resume();
  await vi.advanceTimersByTimeAsync(200);
  await drag(600);
  tracker.end();
  const { clicks, durationMs } = tracker.stop();
  expect(clicks.map((c) => c.upMs)).toEqual([pausedAt, durationMs]);
});
