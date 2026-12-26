import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";

import { offerScreenChat, pressRecordShortcut } from "./atalhos";
import type { ActiveScreenRecorder, FinishedScreenCapture } from "./gravador";
import { createJocaScreenSessionStore, type JocaScreenTarget } from "./sessao";

const chat: JocaScreenTarget = {
  environmentId: EnvironmentId.make("env"),
  threadId: ThreadId.make("thread"),
  threadTitle: "Chat",
};
const noLabels = {
  title: "",
  pausedTitle: "",
  marked: "",
  pause: "",
  resume: "",
  stop: "",
  send: "",
  noMicrophone: "",
  mouseNotFollowed: "",
};

function preparar() {
  const stop = vi.fn(async (): Promise<FinishedScreenCapture> => ({
    sessionId: "s1",
    mimeType: "video/webm",
    durationMs: 1000,
    width: 640,
    height: 360,
    timeline: { width: 640, height: 360, durationMs: 1000, samples: [], clicks: [] },
    previewUrl: "blob:fake",
    videoBlob: new Blob(["video"]),
    voice: null,
    desktopBacked: false,
  }));
  let ready: () => void = () => undefined;
  const startCapture = vi.fn(async () => {
    await new Promise<void>((resolve) => {
      ready = resolve;
    });
    return { stop, elapsedMs: () => 0, recordedBytes: () => 0 } as unknown as ActiveScreenRecorder;
  });
  const uploadAndPrepare = vi.fn();
  const session = createJocaScreenSessionStore({ startCapture, uploadAndPrepare });
  const openPicker = vi.fn();
  const press = () => pressRecordShortcut({ openPicker, session });
  const choose = () =>
    session.startRecording({
      target: chat,
      sourceId: "screen:1",
      kind: "screen",
      label: "Screen",
      labels: noLabels,
    });
  return {
    session,
    press,
    choose,
    openPicker,
    startCapture,
    stop,
    uploadAndPrepare,
    ready: () => ready(),
  };
}

it("starts through the picker and ends in the review with the same shortcut, sending nothing", async () => {
  const t = preparar();
  expect(t.press()).toBe(false);
  const off = offerScreenChat(chat);
  expect(t.press()).toBe(true);
  expect(t.openPicker).toHaveBeenCalledWith(chat);
  expect(t.startCapture).not.toHaveBeenCalled();

  const started = t.choose();
  t.ready();
  await started;
  t.press();
  await vi.waitFor(() => expect(t.session.getSnapshot().reviewOpen).toBe(true));
  expect(t.stop).toHaveBeenCalledWith("review");
  expect(t.uploadAndPrepare).not.toHaveBeenCalled();
  off();
});

it("does not open a second recording with two quick presses", async () => {
  const t = preparar();
  const off = offerScreenChat(chat);
  const started = t.choose();
  // The recording is still coming up.
  t.press();
  expect(t.openPicker).not.toHaveBeenCalled();
  expect(await t.choose()).toBe(false);
  t.ready();
  await started;
  t.press();
  t.press();
  await vi.waitFor(() => expect(t.session.getSnapshot().status).toBe("reviewing"));
  expect(t.stop).toHaveBeenCalledTimes(1);
  expect(t.startCapture).toHaveBeenCalledTimes(1);
  off();
});
