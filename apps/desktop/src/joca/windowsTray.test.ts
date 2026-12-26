import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("electron", () => ({}));

import { mainWindowCloseOutcome } from "./windowsTray.ts";

const parado = {
  platform: "win32",
  action: "background",
  icon: true,
  quitting: false,
  sessionEnding: false,
} as const;

describe("mainWindowCloseOutcome", () => {
  it.each([
    [{}, "hide"],
    [{ platform: "linux" }, "hide"],
    [{ platform: "darwin", icon: false }, "hide"],
    [{ platform: "linux", icon: false }, "quit"],
    [{ icon: false }, "quit"],
    [{ action: "quit" }, "quit"],
    [{ platform: "darwin", action: "quit" }, "quit"],
    [{ quitting: true }, "close"],
    [{ sessionEnding: true }, "close"],
    [{ action: "quit", quitting: true }, "close"],
  ] as const)("%o -> %s", (mudanca, esperado) => {
    expect(mainWindowCloseOutcome({ ...parado, ...mudanca })).toBe(esperado);
  });
});
