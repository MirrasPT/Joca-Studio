import {
  DEFAULT_CLIENT_SETTINGS,
  EnvironmentId,
  MessageId,
  ProjectId,
  ThreadId,
  type JocaScreenPrepareResult,
  type JocaScreenRecord,
  type SpeechTranscriptionOptions,
} from "@t3tools/contracts";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { createScreenRecordingCache } from "./estado";
import {
  buildScreenSpeechOptions,
  createRecordingSizeGuard,
  postScreenVideo,
  SCREEN_RECORDING_MAX_BYTES,
  readDesktopDraftTimeline,
  SCREEN_RECORDING_WARN_BYTES,
  screenSendError,
  startScreenCapture,
  type ActiveScreenRecorder,
  type FinishedScreenCapture,
} from "./gravador";
import { readReviewEdits } from "./rascunhos";
import { createJocaScreenSessionStore } from "./sessao";
import { alignVoiceToClock } from "./voz";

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

function makeFakeCapture(sessionId: string): FinishedScreenCapture {
  return {
    sessionId,
    mimeType: "video/webm",
    durationMs: 4000,
    width: 640,
    height: 360,
    timeline: { width: 640, height: 360, durationMs: 4000, samples: [], clicks: [] },
    previewUrl: `blob:fake/${sessionId}`,
    videoBlob: new Blob(["fake-video"], { type: "video/webm" }),
    desktopBacked: false,
  };
}

function makeFakePrepareResult(recordingId: string, messageId: string): JocaScreenPrepareResult {
  return {
    recordingId,
    moments: [],
    transcriptRef: "test",
    sentMessageId: MessageId.make(messageId),
    fallbackReason: null,
    message: {
      versao: 1,
      via: "local",
      modelo: "transcribe-cpp",
      gravacao: {
        videoPath: "attachment:vid-1",
        videoAttachmentId: "vid-1",
        duracaoMs: 4000,
        largura: 640,
        altura: 360,
        tamanhoBytes: 1024,
      },
      transcricao: { lingua: "auto", texto: "test", segmentos: [] },
      momentos: [],
      mensagemChat: {
        textoComMarcas: "test",
        blocos: [{ tipo: "texto", texto: "test" }],
        videoAnexo: {
          path: "attachment:vid-1",
          attachmentId: "vid-1",
          mimeType: "video/webm",
          bytes: 1024,
        },
      },
    },
  };
}

describe("JocaScreenSessionStore & size/speech guards (round 2 points 1, 3, 4)", () => {
  const envA = EnvironmentId.make("env-a");
  const threadA = ThreadId.make("thread-a");
  const threadB = ThreadId.make("thread-b");

  it("binds recording to the starting chat, blocks concurrent recording in chat B, and always sends to chat A (point 1)", async () => {
    let capturedStartCallbacks: {
      onSizeWarning?: (bytes: number) => void;
      onSizeLimitReached?: (bytes: number) => void;
    } = {};
    const sentTargets: Array<{ environmentId: EnvironmentId; threadId: ThreadId }> = [];
    const registeredTargets: Array<{ environmentId: EnvironmentId; threadId: ThreadId }> = [];

    const store = createJocaScreenSessionStore({
      startCapture: vi.fn(async (input) => {
        capturedStartCallbacks = {
          onSizeWarning: input.onSizeWarning,
          onSizeLimitReached: input.onSizeLimitReached,
        };
        const recorder: ActiveScreenRecorder = {
          sessionId: "scr_chat_a",
          selection: {
            sessionId: "scr_chat_a",
            surfaceId: "win:1",
            kind: "window",
            label: "Test",
            region: { x: 0, y: 0, width: 640, height: 360 },
            scale: 1,
            revision: 1,
          },
          pause: vi.fn(async () => undefined),
          resume: vi.fn(async () => undefined),
          elapsedMs: () => 4000,
          recordedBytes: () => 2048,
          isPaused: () => false,
          stop: vi.fn(async () => makeFakeCapture("scr_chat_a")),
          cancel: vi.fn(async () => undefined),
        };
        return recorder;
      }),
      uploadAndPrepare: vi.fn(async (input) => {
        sentTargets.push({ environmentId: input.environmentId, threadId: input.threadId });
        return makeFakePrepareResult(input.sessionId, "msg-in-a");
      }),
      getSpeechOptions: () => buildScreenSpeechOptions(DEFAULT_CLIENT_SETTINGS),
      getDefaultPolicy: () => "local",
      registerSent: (environmentId, threadId) => {
        registeredTargets.push({ environmentId, threadId });
      },
      discardDesktopDraft: vi.fn(async () => undefined),
      revokeObjectUrl: vi.fn(),
    });

    const startedA = await store.startRecording({
      target: { environmentId: envA, threadId: threadA, threadTitle: "Chat A" },
      sourceId: null,
      kind: "window",
      label: "Test",
      labels: {
        title: "Recording",
        pausedTitle: "Paused",
        marked: "Marked",
        pause: "Pause",
        resume: "Resume",
        stop: "Stop",
        send: "Send",
        noMicrophone: "No microphone",
        mouseNotFollowed: "Mouse not followed",
      },
    });
    expect(startedA).toBe(true);
    expect(store.getSnapshot().status).toBe("recording");
    expect(store.getSnapshot().target?.threadId).toBe(threadA);

    // Switching to Chat B MUST NOT allow starting a second recording.
    const startedB = await store.startRecording({
      target: { environmentId: envA, threadId: threadB, threadTitle: "Chat B" },
      sourceId: null,
      kind: "window",
      label: "Test B",
      labels: {
        title: "Recording",
        pausedTitle: "Paused",
        marked: "Marked",
        pause: "Pause",
        resume: "Resume",
        stop: "Stop",
        send: "Send",
        noMicrophone: "No microphone",
        mouseNotFollowed: "Mouse not followed",
      },
    });
    expect(startedB).toBe(false);
    expect(store.getSnapshot().target?.threadId).toBe(threadA);
    expect(capturedStartCallbacks.onSizeWarning).toBeDefined();

    // Clicking Send (from anywhere) MUST deliver to Chat A, never Chat B.
    await store.stopAndSend();
    expect(sentTargets).toEqual([{ environmentId: envA, threadId: threadA }]);
    expect(registeredTargets).toEqual([{ environmentId: envA, threadId: threadA }]);
    expect(store.getSnapshot().status).toBe("idle");
  });

  it("warns before 46 MB, auto-stops at 46 MB into Review with explanation, and preserves Blob on send failure (point 3)", async () => {
    // 10-minute recording at 500 kbps video + 64 kbps audio (~42.3 MB) fits under 46 MB.
    const tenMinBytes = Math.ceil(((500_000 + 64_000) / 8) * 600);
    expect(tenMinBytes).toBeLessThan(SCREEN_RECORDING_MAX_BYTES);

    const guard = createRecordingSizeGuard({
      warnBytes: SCREEN_RECORDING_WARN_BYTES,
      maxBytes: SCREEN_RECORDING_MAX_BYTES,
    });
    expect(guard.addChunk(20 * 1024 * 1024)).toMatchObject({
      triggerWarning: false,
      triggerLimit: false,
    });
    expect(guard.addChunk(17 * 1024 * 1024)).toMatchObject({
      triggerWarning: true,
      triggerLimit: false,
    });
    // Subsequent chunks do not re-fire the warning.
    expect(guard.addChunk(2 * 1024 * 1024)).toMatchObject({
      triggerWarning: false,
      triggerLimit: false,
    });
    expect(guard.addChunk(8 * 1024 * 1024)).toMatchObject({
      triggerWarning: false,
      triggerLimit: true,
    });

    // End-to-end store reaction when `onSizeWarning` and `onSizeLimitReached` fire.
    let onWarn: ((bytes: number) => void) | undefined;
    let onLimit: ((bytes: number) => void) | undefined;
    const notifications: Array<string> = [];
    let shouldFailFirstSend = true;
    const receivedSpeechOptions: Array<SpeechTranscriptionOptions | undefined> = [];

    const store = createJocaScreenSessionStore({
      startCapture: vi.fn(async (input) => {
        onWarn = input.onSizeWarning;
        onLimit = input.onSizeLimitReached;
        return {
          sessionId: "scr_size_cap",
          selection: {
            sessionId: "scr_size_cap",
            surfaceId: "win:1",
            kind: "window" as const,
            label: "Test",
            region: { x: 0, y: 0, width: 640, height: 360 },
            scale: 1,
            revision: 1,
          },
          pause: async () => undefined,
          resume: async () => undefined,
          elapsedMs: () => 580_000,
          recordedBytes: () => SCREEN_RECORDING_MAX_BYTES,
          isPaused: () => false,
          stop: async () => makeFakeCapture("scr_size_cap"),
          cancel: async () => undefined,
        };
      }),
      uploadAndPrepare: vi.fn(async (input) => {
        receivedSpeechOptions.push(input.speechOptions);
        if (shouldFailFirstSend) {
          shouldFailFirstSend = false;
          throw new Error("Transient upload error");
        }
        return makeFakePrepareResult(input.sessionId, "msg-retried");
      }),
      getSpeechOptions: () =>
        buildScreenSpeechOptions({
          ...DEFAULT_CLIENT_SETTINGS,
          speechLanguage: "auto",
          speechCustomWords: [{ term: "JocaStudio", aliases: [] }],
        }),
      getDefaultPolicy: () => "local",
      registerSent: vi.fn(),
      discardDesktopDraft: vi.fn(async () => undefined),
      revokeObjectUrl: vi.fn(),
      notify: (e) => notifications.push(e.code),
    });

    await store.startRecording({
      target: { environmentId: envA, threadId: threadA, threadTitle: "Chat A" },
      sourceId: null,
      kind: "window",
      label: "Test",
      labels: {
        title: "Recording",
        pausedTitle: "Paused",
        marked: "Marked",
        pause: "Pause",
        resume: "Resume",
        stop: "Stop",
        send: "Send",
        noMicrophone: "No microphone",
        mouseNotFollowed: "Mouse not followed",
      },
    });

    onWarn?.(SCREEN_RECORDING_WARN_BYTES);
    expect(store.getSnapshot().sizeWarning).toBe(true);
    expect(notifications).toContain("size-warning");

    const reviewingReady = new Promise<void>((resolve) => {
      const unsub = store.subscribe(() => {
        if (store.getSnapshot().status === "reviewing") {
          unsub();
          resolve();
        }
      });
    });
    onLimit?.(SCREEN_RECORDING_MAX_BYTES);
    await reviewingReady;

    expect(store.getSnapshot().status).toBe("reviewing");
    expect(store.getSnapshot().sizeLimitReached).toBe(true);
    expect(store.getSnapshot().reviewCapture?.sessionId).toBe("scr_size_cap");
    expect(store.getSnapshot().target?.threadTitle).toBe("Chat A");
    expect(notifications).toContain("size-limit");

    // First send fails -> Review stays open with Blob preserved and error visible.
    await store.sendFromReview({ policy: "local" });
    expect(store.getSnapshot().status).toBe("reviewing");
    expect(store.getSnapshot().sendError).toContain("Transient upload error");
    expect(store.getSnapshot().reviewCapture?.videoBlob.size).toBeGreaterThan(0);

    // Retry succeeds and forwards "auto" + user custom words (point 4).
    const retryRes = await store.sendFromReview({ policy: "local" });
    expect(retryRes?.sentMessageId).toBe(MessageId.make("msg-retried"));
    expect(store.getSnapshot().status).toBe("idle");
    expect(receivedSpeechOptions[0]?.speechLanguage).toBe("auto");
    expect(receivedSpeechOptions[0]?.speechCustomWords).toEqual([
      { term: "JocaStudio", aliases: [] },
    ]);
  });

  const labels = noLabels;
  const request = {
    target: { environmentId: envA, threadId: threadA, threadTitle: "Chat A" },
    sourceId: null,
    kind: "window" as const,
    label: "Test",
    labels,
  };
  const fakeRecorder = (over: Partial<ActiveScreenRecorder> = {}) =>
    ({
      elapsedMs: () => 0,
      recordedBytes: () => 0,
      stop: async () => makeFakeCapture("scr_x"),
      cancel: async () => undefined,
      ...over,
    }) as unknown as ActiveScreenRecorder;

  it("a cancel that arrives after Stop keeps the recording in Review", async () => {
    const store = createJocaScreenSessionStore({ startCapture: async () => fakeRecorder() });
    await store.startRecording(request);
    await store.stopForReview();
    await store.cancel();
    expect(store.getSnapshot().status).toBe("reviewing");
    expect(store.getSnapshot().reviewCapture?.sessionId).toBe("scr_x");
  });

  it("does not start another recording while the last one is still being cancelled", async () => {
    let finishCancel = () => {};
    const store = createJocaScreenSessionStore({
      startCapture: async () =>
        fakeRecorder({ cancel: () => new Promise<void>((resolve) => (finishCancel = resolve)) }),
    });
    await store.startRecording(request);
    const cancelling = store.cancel();
    expect(await store.startRecording(request)).toBe(false);
    finishCancel();
    await cancelling;
    expect(await store.startRecording(request)).toBe(true);
    store.resetForTest();
  });

  it("sends with the model picked in the chat the recording started in", async () => {
    const picked = { instanceId: "codex", model: "chosen" } as never;
    const upload = vi.fn(async () => makeFakePrepareResult("scr_x", "msg"));
    const store = createJocaScreenSessionStore({
      startCapture: async () => fakeRecorder(),
      uploadAndPrepare: upload,
      getDefaultPolicy: () => "local",
      getPickedModel: (target) => (target.threadId === threadA ? picked : undefined),
      registerSent: () => undefined,
    });
    await store.startRecording(request);
    await store.stopAndSend();
    expect(upload).toHaveBeenCalledWith(expect.objectContaining({ modelSelection: picked }));
  });

  it("a recording made in a new chat says how to start that chat", async () => {
    const drafts = useComposerDraftStore.getState();
    const projectId = ProjectId.make("project-a");
    drafts.setLogicalProjectDraftThreadId(
      "project-a",
      { environmentId: envA, projectId },
      DraftId.make("draft-a"),
      { threadId: threadA, envMode: "worktree", branch: "main", startFromOrigin: true },
    );
    const composer = {
      modelSelection: { instanceId: "codex", model: "shown" } as never,
      runtimeMode: "approval-required" as const,
    };
    const upload = vi.fn(async () => makeFakePrepareResult("scr_x", "msg"));
    const store = createJocaScreenSessionStore({
      startCapture: async () => fakeRecorder(),
      uploadAndPrepare: upload,
      getDefaultPolicy: () => "local",
      registerSent: () => undefined,
    });
    await store.startRecording({ ...request, target: { ...request.target, composer } });
    await store.stopAndSend();
    drafts.clearDraftThread(DraftId.make("draft-a"));
    expect(upload).toHaveBeenCalledWith(
      expect.objectContaining({
        newChat: {
          projectId,
          modelSelection: composer.modelSelection,
          runtimeMode: "approval-required",
          interactionMode: "default",
          workspaceStrategy: { type: "worktree", baseRef: "main", startFromOrigin: true },
        },
      }),
    );
  });

  const heard = {
    text: "isto aqui",
    words: [
      { palavra: "isto", t0Ms: 100, t1Ms: 300 },
      { palavra: "aqui", t0Ms: 3000, t1Ms: 3200 },
    ],
  };
  const withVoice = (over: Partial<Parameters<typeof createJocaScreenSessionStore>[0] & object>) =>
    createJocaScreenSessionStore({
      startCapture: async () =>
        fakeRecorder({
          stop: async () => ({ ...makeFakeCapture("scr_v"), voice: new Blob(["pcm"]) }),
        }),
      transcribe: async () => heard,
      cleanText: async (_target, text) => text,
      getSpeechOptions: () => buildScreenSpeechOptions(DEFAULT_CLIENT_SETTINGS),
      getDefaultPolicy: () => "local",
      registerSent: () => undefined,
      revokeObjectUrl: () => undefined,
      ...over,
    });

  it("asks before sending a recording whose voice did not become text", async () => {
    const upload = vi.fn(async () => makeFakePrepareResult("scr_v", "msg"));
    const store = withVoice({
      transcribe: async () => {
        throw screenSendError("voice-model", "No speech model is installed.");
      },
      uploadAndPrepare: upload,
    });
    await store.startRecording(request);
    await store.stopAndSend();
    expect(upload).not.toHaveBeenCalled();
    expect(store.getSnapshot()).toMatchObject({
      status: "reviewing",
      reviewOpen: true,
      transcription: "failed",
      voiceModelMissing: true,
    });
    await store.sendFromReview({ policy: "local", allowWithoutTranscript: true });
    expect(upload).toHaveBeenCalledWith(expect.objectContaining({ allowWithoutTranscript: true }));
    expect(store.getSnapshot().status).toBe("idle");
  });

  it("shows the text as heard and cleans it only when sending, after the cut", async () => {
    const upload = vi.fn(async () => makeFakePrepareResult("scr_v", "msg"));
    const cleanText = vi.fn(async (_target: unknown, text: string) => text.toUpperCase());
    const store = withVoice({ cleanText, uploadAndPrepare: upload });
    await store.startRecording(request);
    await store.stopForReview();
    await vi.waitFor(() => expect(store.getSnapshot().transcription).toBe("done"));
    expect(store.getSnapshot().reviewTranscript).toBe("isto aqui");
    expect(store.getSnapshot().reviewWords).toEqual(heard.words);
    expect(cleanText).not.toHaveBeenCalled();
    await store.sendFromReview({ policy: "gemini-if-connected", trimStartMs: 2000 });
    expect(cleanText.mock.calls.map((call) => call[1])).toEqual(["aqui"]);
    expect(upload).toHaveBeenCalledWith(
      expect.objectContaining({ editedTranscript: "AQUI", transcript: heard }),
    );
  });

  it("asks no model about the text when everything stays on this computer", async () => {
    const upload = vi.fn(async () => makeFakePrepareResult("scr_v", "msg"));
    const cleanText = vi.fn(async (_target: unknown, text: string) => text.toUpperCase());
    const store = withVoice({ cleanText, uploadAndPrepare: upload });
    await store.startRecording(request);
    await store.stopForReview();
    await vi.waitFor(() => expect(store.getSnapshot().transcription).toBe("done"));
    await store.sendFromReview({ policy: "local" });
    expect(cleanText).not.toHaveBeenCalled();
    expect(upload).toHaveBeenCalledWith(
      expect.objectContaining({ editedTranscript: undefined, transcript: heard }),
    );
  });

  it("prepares out of the way, and cancelling keeps the recording", async () => {
    const cancelPreparation = vi.fn(async () => undefined);
    const store = withVoice({
      cancelPreparation,
      uploadAndPrepare: ({ signal }) =>
        new Promise((_, reject) =>
          signal?.addEventListener("abort", () =>
            reject(screenSendError("cancelled", "cancelled")),
          ),
        ),
    });
    await store.startRecording(request);
    await store.stopForReview();
    const sending = store.sendFromReview({ policy: "local" });
    store.hideReview();
    expect(store.getSnapshot()).toMatchObject({ status: "preparing", reviewOpen: false });
    await vi.waitFor(() => expect(store.getSnapshot().transcription).toBe("done"));
    await store.cancelSending();
    await sending;
    expect(cancelPreparation).toHaveBeenCalledWith(envA, "scr_v");
    expect(store.getSnapshot()).toMatchObject({ status: "reviewing", sendProblem: null });
    expect(store.getSnapshot().reviewCapture?.sessionId).toBe("scr_v");
  });

  it("keeps a recording for later without deleting it from this computer", async () => {
    const discardDesktopDraft = vi.fn(async () => undefined);
    const store = withVoice({
      startCapture: async () =>
        fakeRecorder({
          stop: async () => ({ ...makeFakeCapture("scr_k"), voice: null, desktopBacked: true }),
        }),
      discardDesktopDraft,
    });
    await store.startRecording(request);
    await store.stopForReview();
    const edits = {
      trimStartMs: 500,
      trimEndMs: 4000,
      policy: "local" as const,
      editedTranscript: "até já",
    };
    store.keepForLater(edits);
    expect(store.getSnapshot().status).toBe("idle");
    expect(discardDesktopDraft).not.toHaveBeenCalled();
    expect(readReviewEdits("scr_k")).toEqual(edits);
    expect(await store.startRecording(request)).toBe(true);
    store.resetForTest();
  });
});

it("keeps the voice on the clock of the video through a late start and a pause", () => {
  let now = 0;
  let paused = false;
  const align = alignVoiceToClock({ now: () => now, isPaused: () => paused });
  const part = () => new Float32Array(1600);
  now = 400;
  expect(align(part())?.length).toBe(6400);
  // A busy page hands parts over late; none of the voice is dropped or moved.
  now = 900;
  expect(align(part())?.length).toBe(1600);
  now = 600;
  paused = true;
  expect(align(part())).toBeNull();
  paused = false;
  now = 700;
  expect(align(part())?.length).toBe(3200);
});

it("still loads the chat's older recordings after sending one there", async () => {
  const environmentId = EnvironmentId.make("env");
  const threadId = ThreadId.make("thread");
  const record = (id: string) => ({ messageId: MessageId.make(id) }) as JocaScreenRecord;
  const [older, sent] = [record("older"), record("sent")];
  const cache = createScreenRecordingCache(async () => [older]);
  cache.registerSent(environmentId, threadId, sent);
  await cache.ensureLoaded(environmentId, threadId);
  expect(cache.get(environmentId, threadId, MessageId.make("older"))).toBe(older);
  expect(cache.get(environmentId, threadId, MessageId.make("sent"))).toBe(sent);
});

it("says the connection failed when the upload never reaches the server", async () => {
  using _fetch = vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("Failed to fetch"));
  await expect(postScreenVideo("/upload", new Blob(["v"]), "video/webm")).rejects.toMatchObject({
    problem: "unreachable",
  });
});

describe("startScreenCapture on the desktop bridge", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  const setup = (bridge: Record<string, unknown>) => {
    const track = {
      stop: vi.fn(),
      getSettings: () => ({ width: 1920, height: 1080 }),
      addEventListener: vi.fn(),
    };
    const stream = {
      getTracks: () => [track],
      getVideoTracks: () => [track],
      getAudioTracks: () => [],
    };
    class FakeRecorder extends EventTarget {
      static isTypeSupported = () => true;
      static last: FakeRecorder;
      state = "inactive";
      ondataavailable: ((event: { data: Blob }) => void) | null = null;
      constructor() {
        super();
        FakeRecorder.last = this;
      }
      start() {
        this.state = "recording";
      }
      stop() {
        this.state = "inactive";
        this.dispatchEvent(new Event("stop"));
      }
    }
    vi.stubGlobal("MediaRecorder", FakeRecorder);
    vi.stubGlobal("MediaStream", EventTarget);
    const canvas = {
      getContext: () => null,
      captureStream: () => ({ getVideoTracks: () => [track], getTracks: () => [track] }),
      width: 0,
      height: 0,
    };
    // The track reports the size that was asked for; only the picture has the real one.
    const video = {
      videoWidth: 801,
      videoHeight: 601,
      addEventListener: (_name: string, shown: () => void) => shown(),
      play: async () => undefined,
      pause: () => undefined,
    };
    vi.stubGlobal("document", {
      documentElement: { dataset: {} },
      createElement: (name: string) => (name === "canvas" ? canvas : video),
    });
    vi.stubGlobal("navigator", {
      mediaDevices: { getDisplayMedia: async () => stream, getUserMedia: async () => stream },
    });
    vi.stubGlobal("window", {
      setInterval: () => 0,
      clearInterval: () => undefined,
      jocaDesktop: {
        ecra: {
          choose: () => undefined,
          armSource: async () => true,
          startSession: async () => undefined,
          command: async () => null,
          onState: () => () => undefined,
          ...bridge,
        },
      },
    });
    return { track, FakeRecorder };
  };
  const input = {
    threadId: ThreadId.make("thread-a"),
    sourceId: "window:1:0",
    kind: "window" as const,
    label: "Test",
    labels: noLabels,
  };

  it("lets go of the screen when the recording cannot be set up", async () => {
    const { track } = setup({
      startSession: async () => {
        throw new Error("no disk");
      },
    });
    await expect(startScreenCapture(input)).rejects.toThrow("no disk");
    expect(track.stop).toHaveBeenCalled();
  });

  it("stops and keeps every part when the disk refuses one", async () => {
    const disk: Array<string> = [];
    const { FakeRecorder } = setup({
      appendChunk: async ({ dataBase64 }: { dataBase64: string }) => {
        if (disk.length === 1) throw new Error("disk full");
        disk.push(atob(dataBase64));
      },
      finishSession: async () => null,
      readDraftChunk: async () => ({ dataBase64: btoa(disk.join("")), nextOffset: null }),
    });
    const onRemoteCommand = vi.fn();
    const recorder = await startScreenCapture({ ...input, onRemoteCommand });
    for (const part of ["one-", "two-", "three"]) {
      FakeRecorder.last.ondataavailable?.({ data: new Blob([part]) });
    }
    await vi.waitFor(() => expect(onRemoteCommand).toHaveBeenCalledWith("stop"));
    const capture = await recorder.stop("review");
    expect(await capture.videoBlob.text()).toBe("one-two-three");
  });

  it("keeps in the page a recording the disk could not hold in full", async () => {
    const disk: Array<string> = [];
    const { FakeRecorder } = setup({
      appendChunk: async ({ dataBase64 }: { dataBase64: string }) => {
        if (disk.length === 1) throw new Error("disk full");
        disk.push(atob(dataBase64));
      },
      finishSession: async () => null,
      readDraftChunk: async () => ({ dataBase64: btoa(disk.join("")), nextOffset: null }),
    });
    const notices: Array<string> = [];
    const store = createJocaScreenSessionStore({
      getSpeechOptions: () => buildScreenSpeechOptions(DEFAULT_CLIENT_SETTINGS),
      notify: (event) => notices.push(event.code),
    });
    const target = {
      environmentId: EnvironmentId.make("env-a"),
      threadId: input.threadId,
      threadTitle: "Chat A",
    };
    await store.startRecording({ ...input, target });
    for (const part of ["one-", "two-", "three"]) {
      FakeRecorder.last.ondataavailable?.({ data: new Blob([part]) });
    }
    await vi.waitFor(() => expect(store.getSnapshot().status).toBe("reviewing"));
    store.keepForLater({
      trimStartMs: 0,
      trimEndMs: null,
      policy: "local",
      editedTranscript: null,
    });
    expect(store.getSnapshot()).toMatchObject({ status: "reviewing", reviewOpen: false });
    expect(await store.getSnapshot().reviewCapture?.videoBlob.text()).toBe("one-two-three");
    expect(notices).not.toContain("kept");
    expect(store.holdsUnsavedVideo()).toBe(true);
    store.resetForTest();
  });

  it("says when the video starts by the clock both processes share", async () => {
    const command = vi.fn(async (_input: { command: string; atEpochMs?: number }) => null);
    const { FakeRecorder } = setup({ command });
    // This page's own clock stood still for an hour while the computer slept.
    const wall = 1_700_000_000_000;
    vi.setSystemTime(wall);
    vi.stubGlobal("performance", { now: () => 5_000, timeOrigin: wall - 3_605_000 });
    await startScreenCapture(input);
    FakeRecorder.last.dispatchEvent(new Event("start"));
    const start = command.mock.calls.find(([sent]) => sent.command === "start");
    expect(Math.abs(wall - start![0].atEpochMs!)).toBeLessThan(1_000);
  });

  it("records the size of the picture, with even sides, and says there is no microphone", async () => {
    const startSession = vi.fn(async (_input: unknown) => undefined);
    setup({ startSession });
    await startScreenCapture({ ...input, label: "x".repeat(400) });
    expect(startSession).toHaveBeenCalledWith(
      expect.objectContaining({ outputWidth: 800, outputHeight: 600, microphone: false }),
    );
    expect(startSession.mock.calls[0]?.[0]).toMatchObject({
      selection: { label: "x".repeat(200) },
    });
  });

  it("reads back a saved title with accents", async () => {
    const saved = new TextEncoder().encode(JSON.stringify({ windowTitle: "Página de início" }));
    setup({
      readDraftChunk: async ({ offset }: { offset: number }) => ({
        // Cut in the middle of the "á", as a part boundary can.
        dataBase64: btoa(
          String.fromCharCode(...saved.slice(offset, offset === 0 ? 18 : undefined)),
        ),
        nextOffset: offset === 0 ? 18 : null,
      }),
    });
    expect(await readDesktopDraftTimeline("scr_a")).toEqual({ windowTitle: "Página de início" });
  });

  it("waits for the last part when sharing ended by itself", async () => {
    const disk: Array<string> = [];
    const { FakeRecorder } = setup({
      appendChunk: async ({ dataBase64 }: { dataBase64: string }) => {
        disk.push(atob(dataBase64));
      },
      finishSession: async () => null,
      readDraftChunk: async () => ({ dataBase64: btoa(disk.join("")), nextOffset: null }),
    });
    const recorder = await startScreenCapture(input);
    // The browser turns the recorder inactive first and hands over the last part afterwards.
    FakeRecorder.last.state = "inactive";
    const stopping = recorder.stop("review");
    FakeRecorder.last.ondataavailable?.({ data: new Blob(["last"]) });
    FakeRecorder.last.dispatchEvent(new Event("stop"));
    expect(await (await stopping).videoBlob.text()).toBe("last");
  });
});
