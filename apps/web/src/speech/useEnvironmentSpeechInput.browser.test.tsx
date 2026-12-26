import { useLayoutEffect } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import {
  DEFAULT_CLIENT_SETTINGS,
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  type EnvironmentSpeechModel,
  type ProjectId,
  type SpeechCustomWords,
  type SpeechPostProcessingOptions,
  type SpeechTranscriptionOptions,
  type ThreadId,
} from "@t3tools/contracts";

import { act, render, stubGlobal } from "../../test/render";
import { GlobalVoiceInputIndicator } from "../components/chat/GlobalVoiceInputIndicator";
import { VoiceInputSetup } from "../components/chat/VoiceInputSetup";
import type { createBrowserVoiceInputPlatform } from "./browserVoiceInput";
import { useEnvironmentSpeechInput } from "./useEnvironmentSpeechInput";
import {
  chooseAudioDestination,
  chooseTranscriptCleanup,
  bindAudioGrant,
  pendingCloudAudioChoice,
} from "./voiceConsent";
import { jocaAudioDoor } from "../joca/audio/porta";
import { writeBrowserClientSettings } from "../clientPersistenceStorage";

const mocks = vi.hoisted(() => ({
  voice: undefined as unknown as ReturnType<typeof useEnvironmentSpeechInput>,
  settings: {} as Record<string, unknown>,
  connected: new Set<string>(),
  voiceCapable: new Set<string>(),
  cloudVoiceCapable: new Set<string>(),
  canDictate: new Set<string>(),
  prepared: new Map<string, unknown>(),
  primaryEnvironmentId: "primary-env",
  statusRequests: [] as string[],
  statusUnavailable: false,
  statusTier: "accelerated" as "cpu" | "accelerated",
  modelState: "ready" as "ready" | "missing-model",
  statusModelId: "test-model",
  models: [] as EnvironmentSpeechModel[],
  catalogOffline: false,
  download: vi.fn<(modelId: string) => Promise<boolean | void>>(),
  selected: [] as string[],
  selectionFails: false,
  platforms: [] as string[],
  microphoneRequests: [] as string[],
  transcribeCalls: [] as string[],
  cleanupCalls: [] as string[],
  cleanupDraft: vi.fn(),
  cleanupOptions: [] as SpeechPostProcessingOptions[],
  recordingOptions: [] as SpeechTranscriptionOptions[],
  projectWords: {} as Record<string, SpeechCustomWords>,
  transcripts: [] as Array<string | Error>,
  committed: vi.fn(),
  draft: "",
  appleSpeech: false,
  storedDraft: "" as string | null,
  renders: 0,
  onLevel: undefined as ((level: number) => void) | undefined,
  onPcm: undefined as ((pcm: Float32Array, streamed: boolean) => void) | undefined,
  onError: undefined as
    | Parameters<typeof createBrowserVoiceInputPlatform>[0]["onError"]
    | undefined,
}));

vi.mock("../components/sidebar/mainAppLocation", () => ({
  useCloseAppModal: () => () => Promise.resolve(),
}));
vi.mock("../state/session", () => ({
  useEnvironmentScope: (id: string) => mocks.canDictate.has(id),
  usePreparedConnection: (environmentId: string | null) => {
    if (!environmentId || !mocks.connected.has(environmentId)) return Option.none();
    let prepared = mocks.prepared.get(environmentId);
    if (!prepared) {
      prepared = { environmentId, label: environmentId };
      mocks.prepared.set(environmentId, prepared);
    }
    return Option.some(prepared);
  },
}));
vi.mock("../state/clientHostEnvironment", () => ({ useIsClientHostEnvironment: () => false }));
vi.mock("../state/environments", () => ({
  usePrimaryEnvironmentId: () => mocks.primaryEnvironmentId,
}));
vi.mock("../state/presentation", async () => {
  const { Atom } = await import("effect/reactivity");
  return {
    environmentPresentations: {
      presentationAtom: (environmentId: string) =>
        Atom.make(
          mocks.connected.has(environmentId)
            ? {
                entry: { target: { label: environmentId } },
                serverConfig: {
                  environment: {
                    capabilities: {
                      jocaAudioQueue: true,
                      voiceTranscription: mocks.voiceCapable.has(environmentId),
                      cloudVoiceTranscription: mocks.cloudVoiceCapable.has(environmentId),
                    },
                  },
                },
              }
            : null,
        ),
    },
  };
});
vi.mock("../hooks/useSettings", () => ({
  updateClientSettings: vi.fn(),
  getClientSettings: () => ({ ...DEFAULT_CLIENT_SETTINGS, ...mocks.settings }),
  isClientSettingsHydrated: () => true,
  ensureClientSettingsHydrated: async () => {},
  useClientSettingsHydrated: () => true,
  useClientSettings: (selector?: (settings: Record<string, unknown>) => unknown) => {
    const settings = { ...DEFAULT_CLIENT_SETTINGS, ...mocks.settings };
    return selector ? selector(settings) : settings;
  },
  readEnvironmentSettings: (environmentId: string) => ({
    ...DEFAULT_CLIENT_SETTINGS,
    ...mocks.settings,
    ...DEFAULT_SERVER_SETTINGS,
    projectSettingsOverrides: Object.fromEntries(
      Object.entries(environmentId === THREAD_ENV ? mocks.projectWords : {}).map(
        ([projectId, words]) => [projectId, { speechProjectCustomWords: words }],
      ),
    ),
  }),
  useEnvironmentSettings: (
    environmentId: string,
    selector: (settings: Record<string, unknown>) => unknown,
  ) =>
    selector({
      ...DEFAULT_SERVER_SETTINGS,
      projectSettingsOverrides: Object.fromEntries(
        Object.entries(environmentId === THREAD_ENV ? mocks.projectWords : {}).map(
          ([projectId, words]) => [projectId, { speechProjectCustomWords: words }],
        ),
      ),
    }),
}));
vi.mock("./runEnvironmentSpeech", () => ({ runEnvironmentSpeech: Effect.runPromise }));
vi.mock("../components/ui/toast", () => ({ toastManager: { add: vi.fn() } }));
vi.mock("@t3tools/client-runtime/voice-input", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@t3tools/client-runtime/voice-input")>()),
  getEnvironmentSpeechStatus: (prepared: PreparedConnection) =>
    Effect.sync(() => {
      mocks.statusRequests.push(prepared.environmentId);
      if (mocks.statusUnavailable) throw new Error("Temporarily offline");
      return {
        supported: true,
        state: mocks.modelState,
        modelId: mocks.statusModelId,
        model: "Test",
        size: 1,
        supportsStreaming: false,
        supportsTranslation: false,
        acceleration: "auto",
        benchmarkTier: mocks.statusTier,
        modelUnloadTimeout: "min_15",
        gpuDevices: [],
      };
    }),
  downloadEnvironmentSpeechModel: (_prepared: PreparedConnection, modelId: string) =>
    Effect.promise(async () => {
      const cancelled = await mocks.download(modelId);
      return { models: mocks.models, cancelled: cancelled ?? false };
    }),
  selectEnvironmentSpeechModel: (_prepared: PreparedConnection, modelId: string) =>
    Effect.sync(() => {
      mocks.selected.push(modelId);
      if (mocks.selectionFails) throw new Error("selection failed");
      mocks.statusModelId = modelId;
      return { models: mocks.models };
    }),
  getEnvironmentSpeechModels: vi.fn((_prepared: PreparedConnection, includeBenchmarks = false) =>
    Effect.sync(() => {
      if (mocks.catalogOffline) throw new Error("Catalog offline");
      return {
        models: mocks.models.map(({ benchmark, ...model }) =>
          includeBenchmarks ? { ...model, ...(benchmark ? { benchmark } : {}) } : model,
        ),
      };
    }),
  ),
  postProcessEnvironmentTranscript: (
    prepared: PreparedConnection,
    transcript: string,
    draft: unknown,
    options: SpeechPostProcessingOptions,
  ) =>
    Effect.sync(() => {
      mocks.cleanupCalls.push(prepared.environmentId);
      mocks.cleanupDraft(draft);
      mocks.cleanupOptions.push(options);
      return { text: `Cleaned ${transcript}` };
    }),
}));
vi.mock("./appleSpeech", () => ({
  useAppleSpeechLocales: () => (mocks.appleSpeech ? ["en-US"] : []),
}));
vi.mock("./browserVoiceInput", () => ({
  createAppleSpeechVoiceInputPlatform: (
    input: Omit<Parameters<typeof createBrowserVoiceInputPlatform>[0], "prepared">,
  ) => mockPlatform("apple-speech", input),
  createBrowserVoiceInputPlatform: (input: Parameters<typeof createBrowserVoiceInputPlatform>[0]) =>
    mockPlatform(input.prepared.environmentId, input),
}));

function mockPlatform(
  environmentId: string,
  input: Omit<Parameters<typeof createBrowserVoiceInputPlatform>[0], "prepared">,
) {
  mocks.platforms.push(environmentId);
  mocks.onLevel = input.onLevel;
  mocks.onPcm = input.onPcm;
  mocks.onError = input.onError;
  return {
    recorder: {
      uri: `blob:${environmentId}`,
      prepareToRecordAsync: async () => {
        mocks.microphoneRequests.push(environmentId);
      },
      record() {},
      stop: async () => {},
    },
    transcriber: {
      prepare: async () => {
        mocks.recordingOptions.push(input.getTranscriptionOptions());
        return {
          locale: "en",
          transcribe: async () => {
            mocks.transcribeCalls.push(
              input.cloudProvider
                ? `${[input.cloudProvider, (input as { cloudModel?: string }).cloudModel].filter(Boolean).join(":")} via ${environmentId}`
                : environmentId,
            );
            const next = mocks.transcripts.shift() ?? "dictated";
            if (next instanceof Error) throw next;
            return next;
          },
        };
      },
    },
    cancelRecording() {},
    deleteRecording() {},
  };
}

const THREAD_ENV = "thread-env";

function setup(options: { readonly destination?: string | null } = {}) {
  mocks.settings = {};
  setDestination(options.destination ?? null);
  if (!options.destination) localStorage.removeItem("t3code:voice-audio-grant:v1");
  chooseTranscriptCleanup(false);
  mocks.primaryEnvironmentId = "primary-env";
  mocks.connected = new Set(["primary-env", THREAD_ENV, "env-a", "env-b"]);
  mocks.voiceCapable = new Set(["primary-env", THREAD_ENV, "env-a", "env-b"]);
  mocks.cloudVoiceCapable.clear();
  mocks.canDictate = new Set(mocks.voiceCapable);
  mocks.prepared.clear();
  mocks.statusRequests = [];
  mocks.statusUnavailable = false;
  mocks.modelState = "ready";
  mocks.statusTier = "accelerated";
  mocks.statusModelId = "test-model";
  mocks.models = [];
  mocks.catalogOffline = false;
  mocks.download.mockReset();
  mocks.selected = [];
  mocks.selectionFails = false;
  mocks.platforms = [];
  mocks.microphoneRequests = [];
  mocks.transcribeCalls = [];
  mocks.cleanupCalls = [];
  mocks.cleanupDraft.mockClear();
  mocks.cleanupOptions = [];
  mocks.recordingOptions = [];
  mocks.projectWords = {};
  mocks.transcripts = [];
  mocks.committed.mockClear();
  mocks.draft = "";
  mocks.appleSpeech = false;
  mocks.storedDraft = "";
}

function setDestination(environmentId: string | null) {
  chooseAudioDestination(
    environmentId ? { kind: "environment", environmentId: environmentId as EnvironmentId } : null,
  );
}

function Probe(props: {
  readonly projectId?: string;
  readonly projectName?: string;
  readonly cleanup?: boolean;
  readonly showWizard?: boolean;
  readonly ownerKey?: string;
  readonly persistent?: boolean;
  readonly acceptsAudio?: boolean;
  readonly queueThread?: string;
  readonly disabled?: boolean;
  readonly offline?: boolean;
}) {
  const value = useEnvironmentSpeechInput({
    environmentId: THREAD_ENV as EnvironmentId,
    projectId: props.projectId as ProjectId | undefined,
    projectName: props.projectName,
    cleanup: props.cleanup,
    ownerKey: props.ownerKey ?? "draft",
    acceptsAudio: props.acceptsAudio === true,
    disabled: props.disabled,
    offline: props.offline,
    queueTarget: props.queueThread
      ? {
          kind: "thread",
          environmentId: THREAD_ENV as EnvironmentId,
          threadId: props.queueThread as ThreadId,
        }
      : null,
    attachAudio: mocks.committed,
    persistentDraft: props.persistent
      ? {
          readStoredText: () => mocks.storedDraft,
          commitStoredText: (text) => {
            mocks.storedDraft = text;
          },
          open: () => {},
        }
      : undefined,
    readDraft: () => ({
      text: mocks.draft,
      selection: { start: mocks.draft.length, end: mocks.draft.length },
    }),
    commitDraft: mocks.committed,
  });
  useLayoutEffect(() => {
    mocks.voice = value;
    mocks.renders++;
  });
  return props.showWizard ? (
    <VoiceInputSetup
      {...value.setup}
      environmentId={value.transcriptionEnvironmentId}
      status={value.status}
      onOpenChange={value.setup.setOpen}
      onRetryCatalog={value.setup.retryCatalog}
      onDownload={value.setup.download}
      onCancelDownload={value.setup.cancelDownload}
      onStartRecording={value.setup.startRecording}
    />
  ) : null;
}

function expectNoAudioSent() {
  expect(mocks.platforms).toEqual([]);
  expect(mocks.microphoneRequests).toEqual([]);
  expect(mocks.transcribeCalls).toEqual([]);
  expect(mocks.statusRequests).toEqual([]);
}

it.each([["nothing is configured", {}]])(
  "opens destination setup without sending audio when %s",
  async (_, legacy) => {
    setup();
    mocks.settings = { ...legacy, speechSilenceFiltering: true };
    await using screen = await render(<Probe />);
    // The composer mic and the dictation shortcut both gate on this.
    expect(mocks.voice.available).toBe(true);
    await act(() => mocks.voice.start());
    expect(screen.router?.state.location).toMatchObject({
      pathname: "/settings/voice",
      hash: "voice-transcription-destination",
    });
    expectNoAudioSent();
    expect(mocks.committed).not.toHaveBeenCalled();
    expect(mocks.voice.state.phase).toBe("idle");
    expect(mocks.voice.transcriptionEnvironmentId).toBeNull();
    expect(localStorage.getItem("t3code:voice-audio-grant:v1")).toBeNull();
  },
);

it.each([true])(
  "sends audio with silence filtering %s only to the chosen environment",
  async (speechSilenceFiltering) => {
    setup({ destination: "env-a" });
    mocks.settings = { speechSilenceFiltering };
    await using _screen = await render(<Probe />);
    expect(mocks.voice.transcriptionEnvironmentId).toBe("env-a");
    await act(() => mocks.voice.start());
    expect(mocks.voice.state.phase).toBe("recording");
    await act(() => mocks.voice.stop());
    expect(
      new Set([...mocks.platforms, ...mocks.microphoneRequests, ...mocks.transcribeCalls]),
    ).toEqual(new Set(["env-a"]));
    expect(mocks.statusRequests.every((id) => id === "env-a")).toBe(true);
    expect(mocks.recordingOptions[0]?.speechSilenceFiltering).toBe(speechSilenceFiltering);
    // Cleanup is a separate opt-in and stays off by default.
    expect(mocks.cleanupCalls).toEqual([]);
    expect(mocks.committed).toHaveBeenCalledExactlyOnceWith("dictated", expect.anything());
  },
);

it.each([
  ["is disconnected", () => mocks.connected.delete("env-a")],
  ["cannot operate", () => mocks.canDictate.delete("env-a")],
])(
  "does not fall back to another environment when the chosen one %s",
  async (_, breakDestination) => {
    setup({ destination: "env-a" });
    breakDestination();
    await using _screen = await render(<Probe />);
    await act(() => mocks.voice.start());
    expectNoAudioSent();
    expect(mocks.voice.available).toBe(false);
  },
);

it.each([["revoked", null]])(
  "abandons an in-progress recording when consent is %s",
  async (_, next) => {
    setup({ destination: "env-a" });
    await using screen = await render(<Probe />);
    await act(() => mocks.voice.start());
    expect(mocks.voice.state.phase).toBe("recording");
    setDestination(next);
    await screen.rerender(<Probe />);
    if (next === null) expect(mocks.voice.available).toBe(false);
    expect(mocks.voice.state.phase).toBe("idle");
    await act(() => mocks.voice.stop());
    expect(mocks.transcribeCalls).toEqual([]);
    expect(mocks.committed).not.toHaveBeenCalled();
  },
);

it.each([true])(
  "transcribes on this Mac with Apple Speech, never an environment, when available is %s",
  async (available) => {
    setup();
    mocks.appleSpeech = available;
    chooseAudioDestination({ kind: "device" });
    await using _screen = await render(<Probe />);
    expect(mocks.voice.transcriptionEnvironmentId).toBeNull();
    expect(mocks.voice.available).toBe(available);
    await act(() => mocks.voice.start());
    if (!available) {
      expectNoAudioSent();
      return;
    }
    await act(() => mocks.voice.stop());
    expect(new Set([...mocks.platforms, ...mocks.transcribeCalls])).toEqual(
      new Set(["apple-speech"]),
    );
    expect(mocks.statusRequests).toEqual([]);
    expect(mocks.committed).toHaveBeenCalledExactlyOnceWith("dictated", expect.anything());
  },
);

it.each([["a stored thread draft keeps recording into it", true, false]])(
  "when the editor switches owner mid-recording, %s",
  async (_name, persistent, onDevice) => {
    setup({ destination: "env-a" });
    if (onDevice) {
      mocks.appleSpeech = true;
      chooseAudioDestination({ kind: "device" });
    }
    mocks.storedDraft = "Earlier text";
    const view = (ownerKey: string) => (
      <>
        <Probe ownerKey={ownerKey} persistent={persistent} />
        <GlobalVoiceInputIndicator />
      </>
    );
    await using screen = await render(view("thread-a"));
    await act(() => mocks.voice.start());
    expect(mocks.voice.state.phase).toBe("recording");
    // The indicator stays away while the recording's own editor is on screen.
    expect(page.getByRole("button", { name: "Stop voice input" }).query()).toBeNull();

    await screen.rerender(view("thread-b"));
    // One microphone: thread-b cannot start its own recording while thread-a's runs.
    expect(mocks.voice.available).toBe(!persistent);
    if (!persistent) {
      await expect
        .element(page.getByRole("button", { name: "Stop voice input" }))
        .not.toBeInTheDocument();
      expect(mocks.transcribeCalls).toEqual([]);
      expect(mocks.storedDraft).toBe("Earlier text");
      return;
    }
    await page.getByRole("button", { name: "Stop voice input" }).click();

    await vi.waitFor(() => expect(mocks.storedDraft).toBe("Earlier text dictated"));
    expect(mocks.transcribeCalls).toEqual([onDevice ? "apple-speech" : "env-a"]);
    expect(mocks.committed).not.toHaveBeenCalled();
  },
);

function catalogModel(
  id: string,
  languages: readonly string[],
  recommended: boolean,
  errorPercent = 4,
): EnvironmentSpeechModel {
  return {
    id,
    name: id,
    description: "",
    size: 1,
    languages,
    accuracy: 0,
    speed: 0,
    recommended,
    benchmark: {
      accuracy: Object.fromEntries(
        languages.map((language) => [language, { grade: "A", errorPercent }]),
      ),
      secondsPer30s: { accelerated: 2, cpu: 3 },
    },
    supportsStreaming: false,
    supportsLanguageDetection: languages.length > 1,
    supportsTranslation: false,
    active: false,
    state: "downloadable",
  };
}

it.each([["the browser prefers German", ["de-DE"], undefined, "auto", "accelerated"]])(
  "offers and downloads a German-capable model when %s",
  async (_, languages, bridge, speechLanguage, tier) => {
    setup({ destination: "env-a" });
    mocks.settings = { speechLanguage };
    mocks.statusTier = tier as "cpu" | "accelerated";
    using _languages = vi.spyOn(navigator, "languages", "get").mockReturnValue(languages);
    using _bridge = stubGlobal("desktopBridge", bridge);
    const englishDefault = "handy-computer/parakeet-unified-en-0.6b-gguf";
    const german = "handy-computer/nemotron-3.5-asr-streaming-0.6b-gguf";
    mocks.modelState = "missing-model";
    mocks.statusModelId = englishDefault;
    mocks.models = [
      { ...catalogModel(englishDefault, ["en"], true), active: true },
      catalogModel("handy-computer/canary-180m-flash-gguf", ["en", "de", "es", "fr"], true),
      {
        ...catalogModel(german, ["en", "de", "fr"], false, 2),
        benchmark: {
          accuracy: { de: { grade: "A", errorPercent: 2 } },
          secondsPer30s: { cpu: 20, accelerated: 2 },
        },
      },
    ];
    mocks.download.mockResolvedValue(undefined);
    await using _screen = await render(<Probe />);
    await act(() => mocks.voice.start());
    expect(mocks.voice.setup.open).toBe(true);
    await act(() => mocks.voice.setup.download());
    const expected = tier === "cpu" ? "handy-computer/canary-180m-flash-gguf" : german;
    expect(mocks.download).toHaveBeenCalledExactlyOnceWith(expected);
    expect(mocks.voice.setup.model?.id).toBe(expected);
    expect(mocks.voice.setup.model?.recommended).toBe(true);
  },
);

it.each([
  [
    "selects the offered model once its download installed it",
    "installed",
    ["german"],
    null,
    false,
    "english",
  ],
] as const)("%s", async (_, landedState, selected, error, cancelled, initialModelId) => {
  setup({ destination: "env-a" });
  using _languages = vi.spyOn(navigator, "languages", "get").mockReturnValue(["de-DE"]);
  mocks.selectionFails = error !== null && !cancelled;
  mocks.modelState = "missing-model";
  mocks.statusModelId = initialModelId;
  mocks.models = [catalogModel("english", ["en"], true), catalogModel("german", ["de"], true)];
  mocks.download.mockImplementation(async () => {
    mocks.models = [
      { ...mocks.models[0]!, state: "installed", active: true },
      { ...mocks.models[1]!, state: landedState, active: false },
    ];
    mocks.statusModelId = "english";
    mocks.modelState = "ready";
    mocks.statusTier = "accelerated";
    return cancelled;
  });
  await using _screen = await render(<Probe />);
  await act(() => mocks.voice.start());
  expect(mocks.voice.setup.language).toBe("de");
  await act(() => mocks.voice.setup.download());
  expect(mocks.selected).toEqual(selected);
  expect(mocks.voice.setup.error).toBe(error);
  expect(mocks.voice.setup.downloading).toBe(false);
  expect(mocks.voice.setup.step).toBe(landedState === "installed" && !error ? 1 : 0);
});

it("reopens setup on a running download without abandoning it", async () => {
  setup({ destination: "env-a" });
  mocks.modelState = "missing-model";
  mocks.statusModelId = "english";
  mocks.models = [catalogModel("english", ["en"], true)];
  let finish = () => {};
  mocks.download.mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        finish = () => {
          mocks.models = [{ ...mocks.models[0]!, state: "installed", active: true }];
          mocks.modelState = "ready";
          resolve();
        };
      }),
  );
  await using _screen = await render(<Probe />);
  await act(() => mocks.voice.start());
  const download = mocks.voice.setup.download();
  await vi.waitFor(() => expect(mocks.voice.setup.downloading).toBe(true));
  await act(() => mocks.voice.setup.setOpen(false));
  await act(() => mocks.voice.start());
  expect(mocks.voice.setup.open).toBe(true);
  expect(mocks.voice.setup.downloading).toBe(true);
  expect(mocks.voice.setup.model?.id).toBe("english");
  await act(async () => {
    finish();
    await download;
  });
  await vi.waitFor(() => expect(mocks.voice.setup.step).toBe(1));
  expect(mocks.download).toHaveBeenCalledOnce();
  expect(mocks.voice.setup.downloading).toBe(false);
});

it("revokes across windows even before the storage event and survives stale preference writes", async () => {
  setup({ destination: "env-a" });
  await using _screen = await render(<Probe />);
  await act(() => mocks.voice.start());
  expect(mocks.voice.state.phase).toBe("recording");
  const other = document.createElement("iframe");
  document.body.append(other);
  try {
    const storage = other.contentWindow!.localStorage;
    const key = "t3code:voice-audio-grant:v1";
    const grant = JSON.parse(storage.getItem(key)!) as { id: string };
    const canSend = bindAudioGrant(grant.id);
    expect(canSend()).toBe(true);
    const saved = pendingCloudAudioChoice({
      kind: "cloud",
      provider: "openai",
      environmentId: EnvironmentId.make("env-a"),
    });
    expect(canSend()).toBe(true);
    storage.removeItem(key);
    saved();
    expect(storage.getItem(key)).toBeNull();
    expect(canSend()).toBe(false);
    writeBrowserClientSettings({ ...DEFAULT_CLIENT_SETTINGS, wordWrap: false });
    await vi.waitFor(() => expect(mocks.voice.transcriptionEnvironmentId).toBeNull());
    expect(mocks.voice.state.phase).toBe("idle");
    await act(() => mocks.voice.stop());
    expect(mocks.transcribeCalls).toEqual([]);
    setDestination("env-a");
    expect(canSend()).toBe(false);
  } finally {
    other.remove();
  }
});

it("sends audio to OpenRouter only under a device grant naming the exact model", async () => {
  setup();
  mocks.cloudVoiceCapable.add("env-b");
  const key = "t3code:voice-audio-grant:v1";
  const destination = { kind: "cloud", environmentId: "env-b", provider: "openrouter" };
  window.localStorage.setItem(key, JSON.stringify({ id: "no-model", destination }));
  {
    await using _screen = await render(<Probe />);
    await act(() => mocks.voice.start());
    expectNoAudioSent();
  }
  const model = "acme/transcribe-1";
  window.localStorage.setItem(
    key,
    JSON.stringify({ id: "model", destination: { ...destination, model } }),
  );
  await using _screen = await render(<Probe />);
  await act(() => mocks.voice.start());
  await act(() => mocks.voice.stop());
  expect(mocks.transcribeCalls).toEqual([`openrouter:${model} via env-b`]);
  expect(mocks.statusRequests).toEqual([]);
});

it("cleans text on a cloud-only draft environment only while cleanup is separately enabled", async () => {
  setup({ destination: "env-a" });
  mocks.voiceCapable.delete(THREAD_ENV);
  mocks.cloudVoiceCapable.add(THREAD_ENV);
  chooseTranscriptCleanup(true);
  const nearby = "x".repeat(1_024);
  mocks.draft = "unrelated private paragraph " + nearby;
  await using screen = await render(<Probe />);
  await act(() => mocks.voice.start());
  await act(() => mocks.voice.stop());
  expect(mocks.transcribeCalls).toEqual(["env-a"]);
  expect(mocks.cleanupCalls).toEqual([THREAD_ENV]);
  expect(mocks.cleanupDraft).toHaveBeenCalledExactlyOnceWith({
    text: nearby,
    selection: { start: nearby.length, end: nearby.length },
  });
  expect(mocks.committed).toHaveBeenCalledExactlyOnceWith(
    mocks.draft + " Cleaned dictated",
    expect.anything(),
  );

  await act(() => mocks.voice.start());
  chooseTranscriptCleanup(false);
  await screen.rerender(<Probe />);
  await act(() => mocks.voice.stop());
  expect(mocks.cleanupCalls).toHaveLength(1);
});

it("keeps a raw recording when the transcription connection changes", async () => {
  setup({ destination: "env-a" });
  const key = "t3code:voice-raw-audio:v1";
  localStorage.setItem(key, "true");
  try {
    await using screen = await render(<Probe acceptsAudio />);
    await act(() => mocks.voice.start());
    expect(mocks.voice.state.phase).toBe("recording");
    mocks.connected.delete("env-a");
    await screen.rerender(<Probe acceptsAudio />);
    expect(mocks.voice.state.phase).toBe("recording");
    mocks.connected.add("env-a");
    mocks.prepared.delete("env-a");
    await screen.rerender(<Probe acceptsAudio />);
    expect(mocks.voice.state.phase).toBe("recording");
    using _fetch = stubGlobal("fetch", async () => {
      throw new Error("Recording unavailable");
    });
    await act(() => mocks.voice.stop());
    expect(mocks.voice.state.errorCode).toBe("finish-failed");
    expect(mocks.transcribeCalls).toEqual([]);
    setDestination("env-b");
    await screen.rerender(<Probe />);
    expect(mocks.voice.state.phase).toBe("error");
    await act(() => mocks.voice.start());
    await act(() => mocks.voice.stop());
    expect(mocks.transcribeCalls).toEqual(["env-b"]);
  } finally {
    localStorage.removeItem(key);
  }
});

it("does not re-render the recording editor for microphone levels", async () => {
  setup({ destination: THREAD_ENV });
  await using _screen = await render(<Probe />);
  await act(() => mocks.voice.start());
  expect(mocks.voice.state.phase).toBe("recording");
  const renders = mocks.renders;
  expect(mocks.onLevel).toBeDefined();
  await act(() => {
    for (let tick = 0; tick < 5; tick++) mocks.onLevel?.(tick / 5);
  });
  expect(mocks.renders).toBe(renders);
});

it("retries the saved dictation after switching to an audio model", async () => {
  setup({ destination: "env-a" });
  mocks.transcripts = [new Error("Offline"), "recovered"];
  const key = "t3code:voice-raw-audio:v1";
  localStorage.setItem(key, "true");
  try {
    await using screen = await render(<Probe />);
    await act(() => mocks.voice.start());
    await act(() => mocks.voice.stop());
    expect(mocks.voice.state.errorCode).toBe("transcription-failed");
    await screen.rerender(<Probe acceptsAudio />);
    await act(() => mocks.voice.start());
    expect(mocks.microphoneRequests).toHaveLength(1);
    expect(mocks.committed).toHaveBeenCalledExactlyOnceWith("recovered", expect.anything());
    expect(mocks.voice.rawAudio).toBe(true);
  } finally {
    localStorage.removeItem(key);
  }
});

it("delivers a queued submission for a persistent draft after switching owners", async () => {
  setup({ destination: "env-a" });
  const staleSubmit = vi.fn();
  const submit = vi.fn();
  await using screen = await render(<Probe ownerKey="thread-a" persistent />);
  await act(() => mocks.voice.start());
  expect(mocks.voice.state.phase).toBe("recording");
  await act(async () => {
    mocks.voice.submitAfterDictation(staleSubmit);
    mocks.voice.submitAfterDictation(submit);
    await screen.rerender(<Probe ownerKey="thread-b" persistent />);
  });
  await vi.waitFor(() => expect(submit).toHaveBeenCalledExactlyOnceWith("dictated"));
  expect(staleSubmit).not.toHaveBeenCalled();
  expect(mocks.storedDraft).toBe("dictated");
});

it("sends once the words arrive when Send follows a microphone that dropped", async () => {
  setup({ destination: "env-a" });
  await using _screen = await render(<Probe />);
  await act(() => mocks.voice.start());
  const submit = vi.fn();
  await act(async () => {
    mocks.onError!({ message: "The microphone disconnected.", code: "microphone-disconnected" });
    mocks.voice.submitAfterDictation(submit);
  });
  await vi.waitFor(() => expect(submit).toHaveBeenCalledExactlyOnceWith("dictated"));
});

it("cancels a persistent recording immediately on owner switch when the stored draft is gone", async () => {
  setup({ destination: "env-a" });
  await using screen = await render(<Probe ownerKey="thread-a" persistent />);
  await act(() => mocks.voice.start());
  expect(mocks.voice.state.phase).toBe("recording");
  mocks.storedDraft = null;
  await screen.rerender(<Probe ownerKey="thread-b" persistent />);
  await vi.waitFor(() => expect(mocks.voice.state.phase).toBe("idle"));
  expect(mocks.transcribeCalls).toEqual([]);
});

it("keeps a raw recording in its thread draft while a question prompt takes the composer", async () => {
  setup({ destination: "env-a" });
  const key = "t3code:voice-raw-audio:v1";
  localStorage.setItem(key, "true");
  try {
    // ChatComposer switches the owner to the question and turns raw audio off while a prompt is open.
    await using screen = await render(<Probe ownerKey="thread-draft" persistent acceptsAudio />);
    await act(() => mocks.voice.start());
    expect(mocks.voice.state.phase).toBe("recording");
    await screen.rerender(<Probe ownerKey="question:request-1:q1" persistent />);
    expect(mocks.committed).not.toHaveBeenCalled();
    await screen.rerender(<Probe ownerKey="thread-draft" persistent acceptsAudio />);
    expect(mocks.voice.state.phase).toBe("recording");
    using _fetch = stubGlobal("fetch", async () => new Response(new Float32Array(160).buffer));
    await act(() => mocks.voice.stop());
    await vi.waitFor(() => expect(mocks.committed).toHaveBeenCalledOnce());
    expect(mocks.transcribeCalls).toEqual([]);
  } finally {
    localStorage.removeItem(key);
  }
});

const door = (
  add: NonNullable<typeof jocaAudioDoor.current>["add"],
): NonNullable<typeof jocaAudioDoor.current> => ({
  opensTo: (id) => id === "env-a",
  add,
  hold: () => () => {},
  holdsFor: () => false,
  countFor: () => 0,
  chatDeleted: () => {},
});

it("frees the microphone as soon as it stops and leaves each recording with its own chat", async () => {
  setup({ destination: "env-a" });
  using _fetch = stubGlobal("fetch", async () => new Response(new Float32Array([0.1, 0.2]).buffer));
  const add = vi.fn(
    async (..._args: Parameters<NonNullable<typeof jocaAudioDoor.current>["add"]>) => {},
  );
  jocaAudioDoor.current = door(add);
  try {
    await using screen = await render(<Probe ownerKey="first" queueThread="first" persistent />);
    await act(() => mocks.voice.start());
    // Going to another chat ends the recording there, and none of it is lost.
    await screen.rerender(<Probe ownerKey="second" queueThread="second" persistent />);
    await vi.waitFor(() => expect(add).toHaveBeenCalledOnce());
    await vi.waitFor(() => expect(mocks.voice.state.phase).toBe("idle"));
    await act(() => mocks.voice.start());
    expect(mocks.voice.state.phase).toBe("recording");
    const direct = { modelSelection: { instanceId: "codex", model: "test" } } as never;
    const submit = vi.fn();
    await act(async () => mocks.voice.submitAfterDictation(submit, direct));
    await vi.waitFor(() => expect(mocks.voice.state.phase).toBe("idle"));

    expect(
      add.mock.calls.map(([machine, target, recording]) => [
        machine,
        target.threadId,
        recording.direct,
      ]),
    ).toEqual([
      ["env-a", "first", null],
      ["env-a", "second", direct],
    ]);
    expect(mocks.transcribeCalls).toEqual([]);
    expect(submit).not.toHaveBeenCalled();
    expect(mocks.committed).not.toHaveBeenCalled();
  } finally {
    jocaAudioDoor.current = null;
  }
});

it.each(["an approval", "a lost connection"])(
  "gives the queue what was said before %s took the composer",
  async (reason) => {
    setup({ destination: "env-a" });
    using _fetch = stubGlobal(
      "fetch",
      async () => new Response(new Float32Array([0.1, 0.2]).buffer),
    );
    const add = vi.fn(async () => {});
    jocaAudioDoor.current = door(add);
    try {
      await using screen = await render(
        <Probe queueThread="chat" offline={reason !== "an approval"} />,
      );
      await act(() => mocks.voice.start());
      expect(mocks.voice.state.phase).toBe("recording");
      await screen.rerender(<Probe queueThread="chat" disabled />);
      await vi.waitFor(() => expect(add).toHaveBeenCalledOnce());
    } finally {
      jocaAudioDoor.current = null;
    }
  },
);

const savedSeconds = () =>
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
const directSend = { modelSelection: { instanceId: "codex", model: "test" } } as never;

it("keeps the pieces and the typed text while the queue could not store the recording", async () => {
  setup({ destination: "env-a" });
  using _fetch = stubGlobal("fetch", async () => new Response(new Float32Array([0.1, 0.2]).buffer));
  const safe = Promise.withResolvers<void>();
  const add = vi.fn(async () => ({ safe: safe.promise }));
  const letGo = vi.fn();
  jocaAudioDoor.current = { ...door(add), hold: () => letGo };
  // Creates the store before anything here counts what is in it.
  await (await import("../joca/vozFora/historico")).readHistory();
  mocks.committed.mockImplementation((text: string) => {
    mocks.draft = text;
  });
  try {
    await using _screen = await render(<Probe queueThread="chat" />);
    mocks.draft = "typed";
    await act(() => mocks.voice.start());
    mocks.onPcm!(new Float32Array(16_000).fill(0.5), false);
    await vi.waitFor(async () => expect(await savedSeconds()).toBe(1));
    await act(async () => mocks.voice.submitAfterDictation(vi.fn(), directSend));
    await vi.waitFor(() => expect(mocks.voice.state.phase).toBe("idle"));
    expect(add).toHaveBeenCalledOnce();
    expect(await savedSeconds()).toBe(1);
    expect(letGo).not.toHaveBeenCalled();
    await act(async () => safe.resolve());
    await vi.waitFor(async () => expect(await savedSeconds()).toBe(0));
    expect(letGo).toHaveBeenCalledOnce();
  } finally {
    jocaAudioDoor.current = null;
    mocks.committed.mockReset();
    mocks.draft = "";
  }
});

it("keeps what was typed held when a blocked composer cannot take it back", async () => {
  setup({ destination: "env-a" });
  using _fetch = stubGlobal("fetch", async () => new Response(new Float32Array([0.1, 0.2]).buffer));
  const queued = Promise.withResolvers<undefined>();
  const add = vi.fn(() => queued.promise);
  const letGo = vi.fn();
  jocaAudioDoor.current = { ...door(add), hold: () => letGo };
  try {
    await using screen = await render(<Probe queueThread="chat" />);
    mocks.draft = "typed";
    await act(() => mocks.voice.start());
    await act(async () => mocks.voice.submitAfterDictation(vi.fn(), directSend));
    await vi.waitFor(() => expect(add).toHaveBeenCalledOnce());
    await screen.rerender(<Probe queueThread="chat" disabled />);
    await act(async () => queued.reject(new Error("full")));
    await vi.waitFor(() => expect(mocks.voice.state.phase).toBe("error"));
    expect(letGo).not.toHaveBeenCalled();
  } finally {
    jocaAudioDoor.current = null;
    mocks.draft = "";
  }
});

it("saves a dictation on this device while it is made, until the queue has it", async () => {
  setup({ destination: "env-a" });
  using _fetch = stubGlobal("fetch", async () => new Response(new Float32Array([0.1, 0.2]).buffer));
  const history = await import("../joca/vozFora/historico");
  for (const { id } of await history.readHistory()) await history.removeEntry(id);
  const saved = Promise.withResolvers<undefined>();
  const add = vi.fn(() => saved.promise);
  jocaAudioDoor.current = door(add);
  try {
    await using _screen = await render(<Probe queueThread="chat" />);
    await act(() => mocks.voice.start());
    for (let i = 0; i < 3; i++) mocks.onPcm!(new Float32Array(16_000).fill(0.5), false);
    await vi.waitFor(async () => expect(await savedSeconds()).toBe(3));
    await act(async () => void mocks.voice.stop());
    await vi.waitFor(() => expect(add).toHaveBeenCalledOnce());
    expect(await savedSeconds()).toBe(3);
    await act(async () => saved.resolve(undefined));
    await vi.waitFor(async () => expect(await savedSeconds()).toBe(0));
    expect(await history.readHistory()).toEqual([]);
  } finally {
    jocaAudioDoor.current = null;
  }
});

it("sends what was written at Send with the dictation, and gives it back when nothing left", async () => {
  setup({ destination: "env-a" });
  using _fetch = stubGlobal("fetch", async () => new Response(new Float32Array([0.1, 0.2]).buffer));
  let full = false;
  const add = vi.fn(
    async (..._args: Parameters<NonNullable<typeof jocaAudioDoor.current>["add"]>) => {
      if (full) throw new Error("full");
    },
  );
  const letGo = vi.fn();
  let heldWhile: string | null = null;
  jocaAudioDoor.current = {
    ...door(add),
    hold: (_target, text) => {
      heldWhile = mocks.draft;
      expect(text).toBe("before Send");
      return letGo;
    },
  };
  const direct = { modelSelection: { instanceId: "codex", model: "test" } } as never;
  mocks.committed.mockImplementation((text: string) => {
    mocks.draft = text;
  });
  try {
    await using _screen = await render(<Probe queueThread="chat" />);
    const send = async () => {
      mocks.draft = "before Send";
      await act(() => mocks.voice.start());
      await act(async () => mocks.voice.submitAfterDictation(vi.fn(), direct));
      await vi.waitFor(() => expect(mocks.voice.state.phase).not.toMatch(/recording|transcribing/));
    };
    await send();
    expect(mocks.draft).toBe("");
    expect(add.mock.calls[0]?.[2].sent?.text).toBe("before Send");
    // Saved while the composer still had it, so closing here loses nothing.
    expect(heldWhile).toBe("before Send");
    expect(letGo).toHaveBeenCalledOnce();
    full = true;
    await send();
    expect(mocks.draft).toBe("before Send");
  } finally {
    jocaAudioDoor.current = null;
    mocks.committed.mockReset();
    mocks.draft = "";
  }
});

it.each([
  ["the connection drops", "kept", () => setDestination(null)],
  ["the box closes", "kept", null],
  ["the person cancels", "gone", () => mocks.voice.cancel()],
])("with no queue, when %s the recording is %s", async (_, fate, happens) => {
  setup({ destination: "env-a" });
  const history = await import("../joca/vozFora/historico");
  for (const { id } of await history.readHistory()) await history.removeEntry(id);
  await using screen = await render(<Probe ownerKey="comment" />);
  await act(() => mocks.voice.start());
  mocks.onPcm!(new Float32Array(160).fill(0.5), false);
  if (happens) await act(async () => happens());
  else await screen.rerender(<Probe ownerKey="another" />);
  await vi.waitFor(() => expect(mocks.voice.state.phase).toBe("idle"));
  if (fate === "gone") {
    await act(() => mocks.voice.start());
    await act(() => mocks.voice.stop());
    expect(await history.readHistory()).toEqual([]);
    return;
  }
  await vi.waitFor(async () =>
    expect(await history.readHistory()).toMatchObject([{ outcome: "blocked", text: "" }]),
  );
  const [entry] = await history.readHistory();
  expect(await history.readSound(entry!.id)).toHaveLength(320);
});
