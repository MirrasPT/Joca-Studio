import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { setRecordingForSystemMute } from "./silenciarAoGravar";

describe("setRecordingForSystemMute", () => {
  afterEach(() => {
    delete (globalThis as { jocaDesktop?: unknown }).jocaDesktop;
  });

  it("mutes once for overlapping recordings and restores after the last one stops", () => {
    const setSystemAudioMuted = vi.fn(async () => undefined);
    (globalThis as { jocaDesktop?: unknown }).jocaDesktop = { setSystemAudioMuted };
    const composer = {};
    const note = {};

    setRecordingForSystemMute(composer, true);
    setRecordingForSystemMute(composer, true);
    setRecordingForSystemMute(note, true);
    setRecordingForSystemMute(composer, false);
    expect(setSystemAudioMuted.mock.calls).toEqual([[true]]);

    setRecordingForSystemMute(note, false);
    setRecordingForSystemMute(note, false);
    expect(setSystemAudioMuted.mock.calls).toEqual([[true], [false]]);
  });

  it("does nothing outside the desktop app", () => {
    const owner = {};
    expect(() => setRecordingForSystemMute(owner, true)).not.toThrow();
    setRecordingForSystemMute(owner, false);
  });
});
