// JOCA: M-V3
import { EnvironmentId } from "@t3tools/contracts";
import { act, useEffect, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

const harness = vi.hoisted(() => ({
  session: null as import("./voiceInputSession").VoiceInputSession | null,
  chatEnvironments: [] as string[],
}));

vi.mock("@react-navigation/native", () => ({
  createNavigationContainerRef: () => ({ isReady: () => false }),
  useFocusEffect: (callback: () => void | (() => void)) => useEffect(callback, [callback]),
  useRoute: () => ({ key: "thread-route", name: "Thread" }),
}));
// JOCA: M-V3
vi.mock("./voiceDestination", async () => {
  const { Atom } = await import("effect/reactivity");
  return {
    prewarmVoiceDestination: () => {},
    voicePrewarmConnectionAtom: Atom.make(null),
    setChatVoiceEnvironment: (id: string) => harness.chatEnvironments.push(id),
  };
});
vi.mock("./VoiceInputProvider", () => ({
  useGlobalVoiceInput: () => {
    const session = harness.session!;
    const snapshot = useSyncExternalStore(session.subscribe, session.getSnapshot);
    return { ...snapshot, isAvailable: true, isBusy: false, session };
  },
}));

import { useVoiceInputController } from "./useVoiceInputController";
import { VoiceInputSession } from "./voiceInputSession";

function Composer(props: { readonly hidden: boolean; readonly environmentId?: EnvironmentId }) {
  useVoiceInputController({
    ownerKey: "thread-1",
    label: "Thread",
    // JOCA: M-V3
    ...(props.environmentId ? { environmentId: props.environmentId } : {}),
    readDraftMessage: () => "",
    selection: { start: 0, end: 0 },
    hidden: props.hidden,
    onChangeDraftMessage: () => {},
    onChangeSelection: () => {},
  });
  return null;
}

function setup() {
  const session = new VoiceInputSession({
    recorder: {
      uri: "file:///voice.m4a",
      prepareToRecordAsync: async () => {},
      record: () => {},
      stop: async () => {},
    },
    getTranscriber: () => ({
      prepare: async () => ({ locale: "en-US", transcribe: async () => "" }),
    }),
    requestPermission: async () => ({ granted: true, canAskAgain: true }),
    configureRecording: async () => {},
    releaseRecording: async () => {},
    deleteRecording: () => {},
    sampleRecording: () => null,
    publishAudioLevels: () => {},
    keepAwake: () => () => {},
    canStart: () => true,
  });
  harness.session = session;
  harness.chatEnvironments = [];
  const root = createRoot(document.createElement("div"));
  return {
    isFocused: () => session.getSnapshot().focusedOwners.has("thread-1"),
    render: (hidden: boolean, environmentId?: EnvironmentId) =>
      act(() => root.render(<Composer hidden={hidden} environmentId={environmentId} />)),
    [Symbol.dispose]: () => {
      act(() => root.unmount());
      session.dispose();
    },
  };
}

// GlobalVoiceInputControl hides its dictation pill while the recording owner is focused, so a
// composer that stays mounted under display: none (e.g. behind an agent question) must unfocus.
it("unfocuses a hidden composer so the global dictation controls can show", () => {
  using voice = setup();

  voice.render(false);
  expect(voice.isFocused()).toBe(true);

  voice.render(true);
  expect(voice.isFocused()).toBe(false);

  voice.render(false);
  expect(voice.isFocused()).toBe(true);
});

// JOCA: M-V3 — with no choice in Settings → Voice, the open chat's machine transcribes.
it("points dictation at the machine of the chat that gains focus", () => {
  using voice = setup();
  const windows = EnvironmentId.make("windows");
  const mac = EnvironmentId.make("mac");

  voice.render(true, windows);
  expect(harness.chatEnvironments).toEqual([]);

  voice.render(false, windows);
  expect(harness.chatEnvironments).toEqual([windows]);

  voice.render(false, mac);
  expect(harness.chatEnvironments).toEqual([windows, mac]);
});
