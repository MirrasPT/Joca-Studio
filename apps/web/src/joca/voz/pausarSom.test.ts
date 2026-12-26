import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import {
  lerEstadoPausaSom,
  problemasDaPausa,
  readVoicePauseStatus,
  setRecordingForMediaPause,
  type VoicePauseStatus,
} from "./pausarSom";

type Phase = "idle" | "preparing" | "recording" | "transcribing" | "post-processing" | "error";

function installBridge(setVoicePauseMedia: (active: boolean) => Promise<unknown>) {
  (globalThis as { jocaDesktop?: unknown }).jocaDesktop = { setVoicePauseMedia };
}

function phase(owner: object, next: Phase, isEnabled: () => boolean = () => true) {
  setRecordingForMediaPause(owner, next === "preparing" || next === "recording", isEnabled);
}

const enabled = () => true;

describe("setRecordingForMediaPause", () => {
  afterEach(() => {
    delete (globalThis as { jocaDesktop?: unknown }).jocaDesktop;
    vi.restoreAllMocks();
  });

  it("pauses once for overlapping sessions and resumes after the last one stops", () => {
    const setVoicePauseMedia = vi.fn(async () => ({ supported: true }));
    installBridge(setVoicePauseMedia);
    const composer = {};
    const assistant = {};

    setRecordingForMediaPause(composer, true, enabled);
    setRecordingForMediaPause(composer, true, enabled);
    setRecordingForMediaPause(assistant, true, enabled);
    setRecordingForMediaPause(composer, false, enabled);
    expect(setVoicePauseMedia.mock.calls).toEqual([[true]]);

    setRecordingForMediaPause(assistant, false, enabled);
    setRecordingForMediaPause(assistant, false, enabled);
    expect(setVoicePauseMedia.mock.calls).toEqual([[true], [false]]);
  });

  it("never asks the bridge when the setting is off", () => {
    const setVoicePauseMedia = vi.fn(async () => ({ supported: true }));
    installBridge(setVoicePauseMedia);
    const owner = {};

    phase(owner, "preparing", () => false);
    phase(owner, "recording", () => false);
    phase(owner, "idle", () => false);
    expect(setVoicePauseMedia).not.toHaveBeenCalled();
  });

  it("still resumes when the setting is turned off mid-recording", () => {
    const setVoicePauseMedia = vi.fn(async () => ({ supported: true }));
    installBridge(setVoicePauseMedia);
    const owner = {};
    let on = true;
    const isEnabled = vi.fn(() => on);

    phase(owner, "preparing", isEnabled);
    on = false;
    phase(owner, "recording", isEnabled);
    phase(owner, "transcribing", isEnabled);
    expect(isEnabled).toHaveBeenCalledTimes(1);
    expect(setVoicePauseMedia.mock.calls).toEqual([[true], [false]]);
  });

  it("pauses once and resumes once across each phase sequence", () => {
    const setVoicePauseMedia = vi.fn(async () => ({ supported: true }));
    installBridge(setVoicePauseMedia);
    const owner = {};

    for (const next of [
      "preparing",
      "recording",
      "transcribing",
      "post-processing",
      "idle",
    ] as const) {
      phase(owner, next);
    }
    expect(setVoicePauseMedia.mock.calls).toEqual([[true], [false]]);

    setVoicePauseMedia.mockClear();
    phase(owner, "preparing");
    phase(owner, "error");
    expect(setVoicePauseMedia.mock.calls).toEqual([[true], [false]]);
  });

  it("resumes on dispose", () => {
    const setVoicePauseMedia = vi.fn(async () => ({ supported: true }));
    installBridge(setVoicePauseMedia);
    const owner = {};

    phase(owner, "recording");
    setRecordingForMediaPause(owner, false, () => false);
    expect(setVoicePauseMedia.mock.calls).toEqual([[true], [false]]);
  });

  it("does nothing and does not throw outside the desktop app", () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const owner = {};
    expect(() => phase(owner, "recording")).not.toThrow();
    expect(() => phase(owner, "idle")).not.toThrow();
  });

  it("returns synchronously and only warns when the bridge rejects or throws", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    let settle: (() => void) | undefined;
    const setVoicePauseMedia = vi.fn(
      () =>
        new Promise<unknown>((_resolve, reject) => {
          settle = () => reject(new Error("ipc down"));
        }),
    );
    installBridge(setVoicePauseMedia);
    const owner = {};

    expect(phase(owner, "recording")).toBeUndefined();
    expect(setVoicePauseMedia).toHaveBeenCalledTimes(1);
    expect(warn).not.toHaveBeenCalled();
    settle?.();
    const pending = setVoicePauseMedia.mock.results[0]!.value as Promise<unknown>;
    await pending.catch(() => undefined);
    expect(warn).toHaveBeenCalledTimes(1);

    installBridge(() => {
      throw new Error("bridge broke");
    });
    expect(() => phase(owner, "idle")).not.toThrow();
    expect(warn).toHaveBeenCalledTimes(2);
  });
});

describe("readVoicePauseStatus", () => {
  afterEach(() => {
    delete (globalThis as { jocaDesktop?: unknown }).jocaDesktop;
    vi.restoreAllMocks();
  });

  it("is null without the bridge or when the bridge fails", async () => {
    expect(await readVoicePauseStatus()).toBeNull();
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    (globalThis as { jocaDesktop?: unknown }).jocaDesktop = {
      readVoicePauseStatus: async () => {
        throw new Error("ipc down");
      },
    };
    expect(await readVoicePauseStatus()).toBeNull();
  });
});

describe("lerEstadoPausaSom and problemasDaPausa", () => {
  const status: VoicePauseStatus = {
    supported: true,
    platform: "darwin",
    apps: [
      { app: "spotify", state: "ok", at: "2026-12-01T10:00:00.000Z" },
      { app: "music", state: "not-running", at: "2026-12-01T10:00:00.000Z" },
      { app: "chrome", state: "no-javascript", at: "2026-12-01T10:00:00.000Z" },
      { app: "safari", state: "no-automation", at: "2026-12-01T10:00:00.000Z" },
      { app: "windows", state: "timeout", at: "2026-12-01T10:00:00.000Z" },
      { app: "spotify", state: "failed", at: "2026-12-01T10:00:00.000Z" },
      { app: "music", state: "not-installed", at: "2026-12-01T10:00:00.000Z" },
    ],
  };

  it("rejects malformed values", () => {
    for (const value of [
      null,
      undefined,
      "darwin",
      42,
      {},
      { supported: "yes", platform: "darwin", apps: [] },
      { supported: true, platform: "linux", apps: [] },
      { supported: true, platform: "darwin", apps: {} },
      { supported: true, platform: "darwin", apps: [null] },
      { supported: true, platform: "darwin", apps: [{ app: "firefox", state: "ok", at: "x" }] },
      { supported: true, platform: "darwin", apps: [{ app: "chrome", state: "muted", at: "x" }] },
      { supported: true, platform: "darwin", apps: [{ app: "chrome", state: "ok", at: 1 }] },
    ]) {
      expect(lerEstadoPausaSom(value)).toBeNull();
    }
  });

  it("reads a valid status unchanged", () => {
    expect(lerEstadoPausaSom(JSON.parse(JSON.stringify(status)))).toEqual(status);
    expect(lerEstadoPausaSom({ supported: false, platform: "other", apps: [] })).toEqual({
      supported: false,
      platform: "other",
      apps: [],
    });
  });

  it("keeps only the four problem states", () => {
    expect(problemasDaPausa(status)).toEqual([
      { app: "chrome", state: "no-javascript" },
      { app: "safari", state: "no-automation" },
      { app: "windows", state: "timeout" },
      { app: "spotify", state: "failed" },
    ]);
  });
});
