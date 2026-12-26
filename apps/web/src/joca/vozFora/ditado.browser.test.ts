import type { VoiceInputFailure } from "@t3tools/client-runtime/voice-input";
import {
  DEFAULT_CLIENT_SETTINGS,
  type JocaShortcutFired,
  type SpeechTranscriptionOptions,
} from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";

type Reply = { state: string; original?: string; errorCode?: string } | "offline";
const machine = vi.hoisted(() => ({
  settings: {} as object,
  /** What the settings file adds once it is read. */
  hydrate: () => {},
  /** What the engine makes of a recording. */
  hears: (() => ({ state: "ready", original: "olá" })) as () => Reply,
  jobs: new Map<string, { state: string; bytes: number }>(),
  sessions: [] as Array<{ speak: (samples: number) => void; drop: () => void }>,
}));
vi.mock("../../hooks/useSettings", () => ({
  getClientSettings: () => machine.settings,
  ensureClientSettingsHydrated: async () => machine.hydrate(),
  subscribeClientSettings: () => () => undefined,
}));
vi.mock("../../rpc/atomRegistry", () => ({ appAtomRegistry: { get: () => "local" } }));
vi.mock("../../connection/runtime", () => ({ connectionAtomRuntime: {} }));
vi.mock("../../state/presentation", () => ({ environmentPresentations: {} }));
vi.mock("../../state/primaryEnvironment", () => ({ localEnvironmentIdAtom: {} }));
vi.mock("../../state/session", () => ({ readPreparedConnection: () => ({}) }));
vi.mock("../../speech/voiceConsent", () => ({
  readCleanupGrant: () => null,
  readRawAudioChoice: () => null,
  useRawAudioChoice: () => [null],
}));
vi.mock("../../speech/runEnvironmentSpeech", () => ({}));
vi.mock("../definicoes/pessoa", () => ({ personSync: { settings: () => ({}) } }));
vi.mock("../avisos/travar", () => ({ aoTravarTudo: () => () => undefined }));
vi.mock("./pedidosDoAtalho", () => ({ followShortcutAsks: () => () => undefined }));
vi.mock("../assistente/janela", () => ({ isJocaAssistantWindow: false }));
vi.mock("../audio/porta", () => ({ jocaAudioDoor: { current: { opensTo: () => true } } }));
vi.mock("../i18n", () => ({ inPortuguese: async (text: string) => text }));
vi.mock("@t3tools/client-runtime/voice-input", async (original) => ({
  ...(await original<typeof import("@t3tools/client-runtime/voice-input")>()),
  AudioChoice: (await import("effect/Schema")).Any,
  VOICE_AUDIO_GRANT_STORAGE_KEY: "test:grant",
}));
vi.mock("@t3tools/client-runtime/state/joca-audio-link", () => ({
  createJocaAudioAtoms: () => ({ enqueue: "enqueue", get: "get", read: "read", action: "action" }),
}));
vi.mock("@t3tools/client-runtime/state/runtime", () => ({
  runAtomCommand: async (
    _: unknown,
    command: string,
    { input }: { input: { jobId: string; byteLength: number; action: string } },
  ) => {
    const { jobId } = input;
    const heard = machine.hears();
    if (heard === "offline") return { _tag: "Failure" };
    const job = machine.jobs.get(jobId);
    if (command === "enqueue")
      machine.jobs.set(jobId, { state: "received", bytes: input.byteLength });
    if (command === "action")
      machine.jobs.set(jobId, {
        ...job!,
        state: input.action === "send" ? "delivered" : "cancelled",
      });
    if (command === "read")
      return { _tag: "Success", value: { data: btoa("\0".repeat(job!.bytes)), next: null } };
    if (command !== "get") return { _tag: "Success", value: null };
    return {
      _tag: "Success",
      value:
        job && (job.state === "received" ? { ...job, ...heard, revision: 1, sequence: 1 } : job),
    };
  },
}));
// The session and its controller are the real ones; only the microphone is pretended.
vi.mock("../../speech/browserVoiceInput", () => ({
  createBrowserVoiceInputPlatform: (input: {
    onPcm: (pcm: Float32Array, streamed: boolean) => void;
    onError: (failure: VoiceInputFailure) => void;
  }) => {
    const samples: Float32Array<ArrayBuffer>[] = [];
    let uri: string | null = null;
    machine.sessions.push({
      speak: (count) => {
        const pcm = new Float32Array(count).fill(0.5);
        samples.push(pcm);
        input.onPcm(pcm, false);
      },
      drop: () =>
        input.onError({
          message: "The microphone disconnected.",
          code: "microphone-disconnected",
        }),
    });
    return {
      recorder: {
        get uri() {
          return uri;
        },
        prepareToRecordAsync: async () => undefined,
        record: () => undefined,
        stop: async () => {
          uri ??= URL.createObjectURL(new Blob(samples));
        },
      },
      transcriber: null,
      cancelRecording: () => undefined,
      deleteRecording: () => undefined,
    };
  },
}));
vi.mock("../../speech/browserMicrophones", () => ({}));
vi.mock("../../components/ui/toast", () => ({ toastManager: { add: () => undefined } }));
vi.mock("../voz/chatContext", () => ({ jocaChatContextFor: () => undefined }));
vi.mock("../voz/silenciarAoGravar", () => ({ setRecordingForSystemMute: () => undefined }));
vi.mock("../voz/pausarSom", () => ({ setRecordingForMediaPause: () => undefined }));

const options: SpeechTranscriptionOptions = {
  speechLanguage: "pt",
  speechTranslateToEnglish: false,
  speechCustomWords: [],
  speechRemoveFillerWords: false,
  speechSilenceFiltering: false,
};

/** The app from its shortcuts down to the history, on a page that has just loaded. */
async function openPage(focus: { focusToken: string } | null = { focusToken: "box" }) {
  const { start } = await import("./arranque");
  let fire!: (event: JocaShortcutFired) => void;
  let away!: () => void;
  const deliver = vi.fn(async (_: { text: string }) => "pasted");
  const said: string[] = [];
  const keys = { escape: false };
  (globalThis as { jocaDesktop?: unknown }).jocaDesktop = {
    vozFora: {
      supported: true,
      focus: async () => focus && { ...focus, app: "Chrome", pictures: false },
      deliver,
      release: async () => undefined,
      picture: async () => "",
      onStop: (listener: () => void) => ((away = listener), () => undefined),
    },
    janela: {
      sync: async ({ view }: { view: { title: string; detail?: string } }) =>
        said.push(view.title, ...(view.detail ? [view.detail] : [])),
    },
    atalhos: {
      set: async ({ command, shortcut }: { command: string; shortcut: unknown }) => {
        if (command === "joca.capture.cancel") keys.escape = shortcut !== null;
        return { registered: true, suggestions: [], state: { release: true } };
      },
      onFired: (listener: typeof fire) => ((fire = listener), () => undefined),
    },
  };
  const leave = start() ?? (() => undefined);
  let count = 0;
  const press = () =>
    fire({ command: "joca.voice.global", phase: "down", sessionId: `press-${++count}` });
  const record = async (seconds = 2) => {
    press();
    await vi.waitFor(() => expect(said).toContain("Dictating"));
    for (let i = 0; i < seconds; i++) machine.sessions.at(-1)!.speak(16_000);
  };
  const history = async () => (await import("./historico")).readHistory();
  const escape = () => fire({ command: "joca.capture.cancel", phase: "down", sessionId: "escape" });
  return { leave, press, escape, record, keys, away: () => away(), said, deliver, history };
}

const savedPieces = () =>
  new Promise<number>((resolve, reject) => {
    const opening = indexedDB.open("joca:external-dictation");
    opening.onerror = () => reject(opening.error);
    opening.onsuccess = () => {
      const count = opening.result.transaction("pieces").objectStore("pieces").count();
      count.onsuccess = () => {
        opening.result.close();
        resolve(count.result);
      };
    };
  });

/** An empty history, a machine that hears "olá", and no page left over at the end. */
async function setup() {
  machine.settings = { ...DEFAULT_CLIENT_SETTINGS, voiceShortcutMode: "toggle" };
  machine.hears = () => ({ state: "ready", original: "olá" });
  machine.hydrate = () => {};
  machine.jobs.clear();
  machine.sessions.length = 0;
  localStorage.clear();
  const store = await import("./historico");
  const pages = new DisposableStack();
  return {
    store,
    openPage: async (focus?: { focusToken: string } | null) => {
      const page = await openPage(focus);
      pages.defer(page.leave);
      return page;
    },
    async [Symbol.asyncDispose]() {
      pages.dispose();
      for (const { id } of await store.readHistory()) await store.removeEntry(id);
    },
  };
}

it("transcribes what was said when the computer locks mid-dictation", async () => {
  await using test = await setup();
  const app = await test.openPage();
  await app.record();
  app.away();
  await vi.waitFor(() => expect(app.deliver).toHaveBeenCalledOnce());
  expect(app.deliver.mock.calls[0]![0].text).toBe("olá");
  expect(app.said).not.toContain("Dictation cancelled");
  await vi.waitFor(async () => expect(await app.history()).toMatchObject([{ text: "olá" }]));
});

it("transcribes what was said when the microphone drops", async () => {
  await using test = await setup();
  const app = await test.openPage();
  await app.record();
  expect(app.keys.escape).toBe(true);
  machine.sessions[0]!.drop();
  await vi.waitFor(() => expect(app.deliver).toHaveBeenCalledOnce());
  expect(app.keys.escape).toBe(false);
  expect(app.said).toContain("The microphone disconnected. What you said until then was kept.");
  app.said.length = 0;
  await app.record();
  expect(machine.sessions).toHaveLength(2);
});

it("still transcribes and copies when no box was found", async () => {
  await using test = await setup();
  const app = await test.openPage(null);
  await app.record();
  app.press();
  await vi.waitFor(() => expect(app.deliver).toHaveBeenCalledOnce());
});

it("keeps a failed dictation with the history off, until the person copies it", async () => {
  await using test = await setup();
  machine.settings = { ...machine.settings, jocaVoiceHistoryDays: 0 };
  machine.hears = () => ({ state: "failed", errorCode: "transcription" });
  const app = await test.openPage();
  await app.record();
  app.press();
  await vi.waitFor(() => expect(app.said).toContain("Could not finish dictation"));
  await test.store.pruneHistory();
  const [entry] = await app.history();
  expect(await test.store.readSound(entry!.id)).toHaveLength(64_000);
  await test.store.changeEntry(entry!.id, { outcome: "copied" });
  expect(await app.history()).toEqual([]);
});

it("counts what a shorter history would delete before anything is deleted", async () => {
  await using test = await setup();
  const app = await test.openPage();
  await app.record();
  app.press();
  await vi.waitFor(() => expect(app.deliver).toHaveBeenCalledOnce());
  await vi.waitFor(async () => expect(await app.history()).toHaveLength(1));
  expect(await test.store.countLost({ days: 0 })).toEqual({ dictations: 1, recordings: 0 });
  expect(await test.store.countLost({ limitMb: 0 })).toEqual({ dictations: 0, recordings: 1 });
  expect(await test.store.countLost({ days: 30 })).toEqual({ dictations: 0, recordings: 0 });
  expect(await app.history()).toHaveLength(1);
});

it("leaves the words on the machine when this computer cannot save them", async () => {
  await using test = await setup();
  machine.hears = () => ({ state: "failed", errorCode: "transcription" });
  const app = await test.openPage();
  using broken = vi.spyOn(IDBDatabase.prototype, "transaction").mockImplementation(() => {
    throw new Error("disk full");
  });
  await app.record();
  app.press();
  await vi.waitFor(() => expect(app.said).toContain("Could not finish dictation"));
  expect([...machine.jobs.values()].map(({ state }) => state)).toEqual(["received"]);
  expect(await app.history()).toHaveLength(1);
  // Trying again gets the words, and they are still only in memory.
  machine.hears = () => ({ state: "ready", original: "olá" });
  const { recover } = await import("./fila");
  await recover(() => false);
  expect(await app.history()).toMatchObject([{ text: "olá" }]);
  expect([...machine.jobs.values()].map(({ state }) => state)).toEqual(["received"]);
  // Closing the app takes the memory along; the next one asks the machine.
  app.leave();
  broken.mockRestore();
  await test.store.removeEntry((await app.history())[0]!.id);
  const after = await test.openPage();
  await vi.waitFor(async () =>
    expect(await after.history()).toMatchObject([{ text: "olá", bytes: 64_000 }]),
  );
  await vi.waitFor(() =>
    expect([...machine.jobs.values()].map(({ state }) => state)).toEqual(["cancelled"]),
  );
});

it("does not go back to a dictation without its words when the disk works again", async () => {
  await using test = await setup();
  const pieces = test.store.keepPieces("again");
  for (let i = 0; i < 2; i++) pieces.add(new Float32Array(16_000).fill(0.5), options);
  await vi.waitFor(async () => expect(await savedPieces()).toBe(2));
  pieces.end();
  const audio = new Uint8Array(64_000);
  const entry = { id: "again", app: "", time: 1, original: "", text: "", options } as const;
  using broken = vi.spyOn(IDBDatabase.prototype, "transaction").mockImplementation(() => {
    throw new Error("disk full");
  });
  await test.store.saveHistory({ ...entry, outcome: "blocked", bytes: audio.length }, audio);
  await test.store.changeEntry("again", { original: "olá", text: "olá" });
  broken.mockRestore();
  await test.store.joinPieces(false);
  expect(await test.store.readEntry("again")).toMatchObject({ text: "olá" });
});

it("saves a recording for a chat while it is made, and leaves it to the person", async () => {
  await using test = await setup();
  const { backUpRecording, recoverRecordings } = await import("../audio/guardarGravacao");
  const backup = backUpRecording("A chat");
  for (let i = 0; i < 3; i++) backup.add(new Float32Array(16_000).fill(0.5), options);
  await vi.waitFor(async () => expect(await savedPieces()).toBe(3));
  await recoverRecordings();
  expect(await test.store.readHistory()).toEqual([]);
  backup.end();
  await recoverRecordings();
  await test.openPage();
  expect(await test.store.readHistory()).toMatchObject([
    { app: "A chat", outcome: "blocked", text: "", bytes: 96_000 },
  ]);
  expect(machine.jobs.size).toBe(0);
});

it("keeps a recording in which nothing was heard", async () => {
  await using test = await setup();
  machine.hears = () => ({ state: "failed", errorCode: "no-speech" });
  const app = await test.openPage();
  await app.record();
  app.press();
  await vi.waitFor(async () =>
    expect(await app.history()).toMatchObject([{ silent: true, bytes: 64_000 }]),
  );
  await vi.waitFor(() => expect([...machine.jobs.values()][0]!.state).toBe("cancelled"));
  const [entry] = await app.history();
  expect(await test.store.readSound(entry!.id)).toHaveLength(64_000);
});

it("recovers what a reload cut short", async () => {
  await using test = await setup();
  // What a page that went away mid-dictation leaves on disk: pieces that nobody is making any more.
  const pieces = test.store.keepPieces("cut-short");
  for (let i = 0; i < 3; i++) pieces.add(new Float32Array(16_000).fill(0.5), options);
  await vi.waitFor(async () => expect(await savedPieces()).toBe(3));
  pieces.end();
  const app = await test.openPage();
  await vi.waitFor(async () =>
    expect(await app.history()).toMatchObject([{ id: "cut-short", text: "olá", bytes: 96_000 }]),
  );
  expect(app.deliver).not.toHaveBeenCalled();
});

it("throws the words away when the person presses Esc, and not after a reload either", async () => {
  await using test = await setup();
  const app = await test.openPage();
  await app.record(3);
  await vi.waitFor(async () => expect(await savedPieces()).toBe(3));
  app.escape();
  await vi.waitFor(async () => expect(await savedPieces()).toBe(0));
  const after = await test.openPage();
  expect(await after.history()).toEqual([]);
  expect(machine.jobs.size).toBe(0);
});

it("does not bring back a dictation deleted while it was being transcribed", async () => {
  await using test = await setup();
  machine.hears = () => ({ state: "transcribing" });
  const app = await test.openPage();
  await app.record();
  app.press();
  await vi.waitFor(async () => expect(await app.history()).toHaveLength(1));
  await test.store.removeEntry((await app.history())[0]!.id);
  machine.hears = () => ({ state: "ready", original: "olá" });
  await vi.waitFor(() => expect(app.deliver).toHaveBeenCalled(), 5_000);
  await vi.waitFor(() => expect([...machine.jobs.values()][0]!.state).toBe("delivered"));
  expect(await app.history()).toEqual([]);
});

it("never deletes by itself what this app heard no words in", async () => {
  await using test = await setup();
  machine.settings = { ...machine.settings, jocaVoiceHistoryLimitMb: 0 };
  const { keepAside } = await import("../audio/guardarGravacao");
  const bytes = new Uint8Array(32_000);
  await keepAside(
    {
      jobId: "from-a-chat",
      target: {} as never,
      sequence: 1,
      encoding: "pcm16",
      options,
      bytes,
      silent: true,
    },
    "A chat",
  );
  // Silence in another program still follows the period, like any delivered dictation.
  const other = { id: "outside", app: "", time: 1, original: "", text: "", options, silent: true };
  await test.store.saveHistory({ ...other, outcome: "blocked", bytes: bytes.length }, bytes);
  await test.store.pruneHistory();
  expect(await test.store.readHistory()).toMatchObject([{ id: "from-a-chat", bytes: 32_000 }]);
});

it("deletes the pieces too when the person deletes everything", async () => {
  await using test = await setup();
  const pieces = test.store.keepPieces("full-disk");
  for (let i = 0; i < 2; i++) pieces.add(new Float32Array(16_000).fill(0.5), options);
  await vi.waitFor(async () => expect(await savedPieces()).toBe(2));
  pieces.end();
  const audio = new Uint8Array(64_000);
  const entry = { id: "full-disk", app: "", time: 1, original: "", text: "", options } as const;
  using broken = vi.spyOn(IDBDatabase.prototype, "transaction").mockImplementation(() => {
    throw new Error("disk full");
  });
  await test.store.saveHistory({ ...entry, outcome: "blocked", bytes: audio.length }, audio);
  broken.mockRestore();
  await test.store.removeAll();
  expect(await savedPieces()).toBe(0);
});

it("finds a recording whose first second could not be written", async () => {
  await using test = await setup();
  await test.store.readHistory();
  using broken = vi.spyOn(IDBDatabase.prototype, "transaction").mockImplementationOnce(() => {
    throw new Error("disk full");
  });
  const pieces = test.store.keepPieces("late");
  pieces.add(new Float32Array(16_000).fill(0.5), options);
  await vi.waitFor(() => expect(broken).toHaveBeenCalled());
  for (let i = 0; i < 2; i++) pieces.add(new Float32Array(16_000).fill(0.5), options);
  await vi.waitFor(async () => expect(await savedPieces()).toBe(2));
  pieces.end();
  expect(await test.store.joinPieces(false)).toMatchObject([{ id: "late", bytes: 64_000 }]);
});

it("leaves a recording another window is making, and takes it once that window closes", async () => {
  await using test = await setup();
  const pieces = test.store.keepPieces("elsewhere");
  pieces.add(new Float32Array(16_000).fill(0.5), options);
  await vi.waitFor(async () => expect(await savedPieces()).toBe(1));
  pieces.end();
  // A real second window of this app, holding the recording's lock.
  const other = document.body.appendChild(document.createElement("iframe"));
  const held = Promise.withResolvers<void>();
  void other.contentWindow!.navigator.locks.request("joca-recording:elsewhere", () => {
    held.resolve();
    return new Promise<void>(() => {});
  });
  await held.promise;
  expect(await test.store.joinPieces(false)).toEqual([]);
  other.remove();
  await vi.waitFor(async () =>
    expect(await test.store.joinPieces(false)).toMatchObject([{ id: "elsewhere" }]),
  );
});

it("frees the oldest audio at the limit, never the only copy of the words", async () => {
  await using test = await setup();
  // A larger limit of the person's own counts even before the settings are read.
  machine.settings = { ...machine.settings, jocaVoiceHistoryLimitMb: 0 };
  machine.hydrate = () => {
    machine.settings = { ...machine.settings, jocaVoiceHistoryLimitMb: 1 };
  };
  const entry = { app: "", original: "", outcome: "pasted", options, bytes: 600_000 } as const;
  const audio = new Uint8Array(600_000);
  await test.store.saveHistory({ ...entry, id: "first", time: 0, text: "um" }, audio);
  expect(await test.store.readEntry("first")).toMatchObject({ bytes: 600_000 });
  await test.store.removeEntry("first");
  await test.store.saveHistory({ ...entry, id: "a", time: 1, text: "" }, audio);
  await test.store.saveHistory({ ...entry, id: "b", time: 2, text: "dois" }, audio);
  await test.store.saveHistory({ ...entry, id: "c", time: 3, text: "três" }, audio);
  expect((await test.store.readHistory()).map(({ id, text, bytes }) => [id, text, bytes])).toEqual([
    ["c", "três", 0],
    ["b", "dois", 0],
    ["a", "", 600_000],
  ]);
});
