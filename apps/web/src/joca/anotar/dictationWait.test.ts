import type { VoiceInputState } from "@t3tools/client-runtime/voice-input";
import { describe, expect, it, vi } from "vite-plus/test";

import { createDictationBoard, DICTATION_SUBMIT_TIMEOUT_MS } from "./dictationWait";

const phase = (value: VoiceInputState["phase"], error: string | null = null): VoiceInputState => ({
  phase: value,
  error,
  errorAction: error ? "retry" : null,
});

describe("createDictationBoard", () => {
  it("sends at once when no note is dictating", async () => {
    const board = createDictationBoard();
    board.report("a", { state: phase("idle"), stop: vi.fn() });
    await expect(board.wait()).resolves.toEqual({ kind: "done" });
  });

  it("stops each recording note once and waits for every busy note to land", async () => {
    const board = createDictationBoard();
    const stopA = vi.fn();
    const stopB = vi.fn();
    board.report("a", { state: phase("recording"), stop: stopA });
    board.report("b", { state: phase("preparing"), stop: stopB });
    const outcome = vi.fn();
    void board.wait().then(outcome);
    expect(stopA).toHaveBeenCalledOnce();
    expect(stopB).not.toHaveBeenCalled();

    board.report("a", { state: phase("transcribing"), stop: stopA });
    board.report("b", { state: phase("recording"), stop: stopB });
    board.report("b", { state: phase("recording"), stop: stopB });
    expect(stopB).toHaveBeenCalledOnce();
    board.report("a", { state: phase("idle"), stop: stopA });
    await Promise.resolve();
    expect(outcome).not.toHaveBeenCalled();

    board.report("b", { state: phase("idle"), stop: stopB });
    await expect(board.wait()).resolves.toEqual({ kind: "done" });
    expect(outcome).toHaveBeenCalledWith({ kind: "done" });
  });

  it("drops the send when Escape cancels the wait, even if the note then goes idle", async () => {
    const board = createDictationBoard();
    board.report("a", { state: phase("transcribing"), stop: vi.fn() });
    const outcome = board.wait();
    board.cancel();
    board.report("a", { state: phase("idle"), stop: vi.fn() });
    await expect(outcome).resolves.toEqual({ kind: "cancelled" });
    await expect(board.wait()).resolves.toEqual({ kind: "done" });
  });

  it("names a failed dictation and still lets the send go", async () => {
    const board = createDictationBoard();
    board.report("a", { state: phase("transcribing"), stop: vi.fn() });
    const outcome = board.wait();
    board.report("a", { state: phase("error", "No speech was detected."), stop: vi.fn() });
    await expect(outcome).resolves.toEqual({ kind: "failed", error: "No speech was detected." });
  });

  it("gives up at the deadline instead of hanging", async () => {
    using _timers = { [Symbol.dispose]: () => vi.useRealTimers() };
    vi.useFakeTimers();
    const board = createDictationBoard();
    board.report("a", { state: phase("post-processing"), stop: vi.fn() });
    const outcome = vi.fn();
    void board.wait().then(outcome);

    vi.advanceTimersByTime(DICTATION_SUBMIT_TIMEOUT_MS - 1);
    await Promise.resolve();
    expect(outcome).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    await vi.waitFor(() => expect(outcome).toHaveBeenCalledWith({ kind: "timeout" }));
  });

  it("releases the send when a dictating note leaves the layer", async () => {
    const board = createDictationBoard();
    board.report("a", { state: phase("recording"), stop: vi.fn() });
    const outcome = board.wait();
    board.report("a", null);
    await expect(outcome).resolves.toEqual({ kind: "done" });
  });
});
