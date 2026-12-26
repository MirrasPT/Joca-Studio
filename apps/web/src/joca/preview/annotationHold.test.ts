import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { type EnvironmentId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import { ANNOTATION_HOLD_RENEW_MS, beginAnnotationHold, isAnnotationHeld } from "./annotationHold";

const runAtomCommand = vi.hoisted(() => vi.fn());
vi.mock("@t3tools/client-runtime/state/runtime", () => ({ runAtomCommand }));
vi.mock("~/state/preview", () => ({ previewEnvironment: { setAnnotationHold: "setHold" } }));

const ref = scopeThreadRef("env-1" as EnvironmentId, ThreadId.make("thread-1"));

const sent = () =>
  runAtomCommand.mock.calls.map(([, command, value]) => ({ command, ...value.input }));

describe("beginAnnotationHold", () => {
  it("renews while any layer holds the tab and releases once the last one ends", () => {
    using _timers = { [Symbol.dispose]: () => vi.useRealTimers() };
    vi.useFakeTimers();
    runAtomCommand.mockClear();

    const endPick = beginAnnotationHold(ref, "pick", "tab_a");
    const endStream = beginAnnotationHold(ref, "stream", "tab_a");
    expect(isAnnotationHeld(ref)).toBe(true);
    expect(sent()).toEqual([
      expect.objectContaining({
        command: "setHold",
        threadId: "thread-1",
        tabId: "tab_a",
        held: true,
      }),
    ]);

    vi.advanceTimersByTime(ANNOTATION_HOLD_RENEW_MS * 2);
    expect(sent()).toHaveLength(3);
    expect(new Set(sent().map((input) => input.holdId)).size).toBe(1);

    endPick();
    endPick();
    expect(isAnnotationHeld(ref)).toBe(true);
    expect(sent().every((input) => input.held)).toBe(true);

    endStream();
    expect(isAnnotationHeld(ref)).toBe(false);
    expect(sent().at(-1)).toMatchObject({ tabId: "tab_a", held: false });

    vi.advanceTimersByTime(ANNOTATION_HOLD_RENEW_MS * 3);
    expect(sent()).toHaveLength(4);
  });

  it("holds a file layer with a null tab under its own hold id", () => {
    using _timers = { [Symbol.dispose]: () => vi.useRealTimers() };
    vi.useFakeTimers();
    runAtomCommand.mockClear();

    const endFile = beginAnnotationHold(ref, "file", null);
    const endPick = beginAnnotationHold(ref, "pick", "tab_a");
    const [file, pick] = sent();
    expect(file).toMatchObject({ tabId: null, held: true });
    expect(pick?.holdId).not.toBe(file?.holdId);

    endPick();
    expect(isAnnotationHeld(ref)).toBe(true);
    endFile();
    expect(isAnnotationHeld(ref)).toBe(false);
    expect(
      sent()
        .filter((input) => !input.held)
        .map((input) => input.tabId),
    ).toEqual(["tab_a", null]);
  });
});
