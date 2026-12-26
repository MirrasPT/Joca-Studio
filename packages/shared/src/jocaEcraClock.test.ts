import { describe, expect, it } from "vite-plus/test";

import {
  createJocaScreenClock,
  formatScreenTimestamp,
  projectPointToRegion,
} from "./jocaEcraClock.ts";

describe("jocaEcraClock", () => {
  it("discounts paused intervals and stays strictly monotonic", () => {
    const clock = createJocaScreenClock();
    clock.start(1000);
    expect(clock.now(2500)).toBe(1500);

    // Pause for 5 seconds
    expect(clock.pause(3000)).toBe(2000);
    expect(clock.isPaused()).toBe(true);
    expect(clock.now(6000)).toBe(2000);

    // Resume at 8000 -> logical clock must resume right at 2000 ms
    expect(clock.resume(8000)).toBe(2000);
    expect(clock.isPaused()).toBe(false);
    expect(clock.now(9500)).toBe(3500);

    // Second pause of 10 seconds
    expect(clock.pause(10000)).toBe(4000);
    expect(clock.resume(20000)).toBe(4000);
    expect(clock.now(21250)).toBe(5250);

    const snap = clock.snapshot(21250);
    expect(snap.elapsedMs).toBe(5250);
    expect(snap.pausedTotalMs).toBe(15000);
  });

  it("projects screen coordinates into region-relative pixels and normalized [0..1] values", () => {
    const region = { x: 200, y: 100, width: 800, height: 400 };
    const inside = projectPointToRegion(600, 300, region, 1600, 800);
    expect(inside).toEqual({
      inside: true,
      x: 800,
      y: 400,
      normX: 0.5,
      normY: 0.5,
    });

    const outside = projectPointToRegion(50, 900, region, 1600, 800);
    expect(outside.inside).toBe(false);
    expect(outside.normX).toBe(0);
    expect(outside.normY).toBe(1);
    expect(outside.x).toBe(0);
    expect(outside.y).toBe(800);
  });

  it("formats MM:SS timestamps cleanly", () => {
    expect(formatScreenTimestamp(0)).toBe("00:00");
    expect(formatScreenTimestamp(12_480)).toBe("00:12");
    expect(formatScreenTimestamp(65_600)).toBe("01:06");
    expect(formatScreenTimestamp(600_000)).toBe("10:00");
  });
});
