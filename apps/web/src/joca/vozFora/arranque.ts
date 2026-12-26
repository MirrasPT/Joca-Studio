import type { JocaStart } from "@t3tools/client-runtime/joca/arranque";
import { AudioChoice, VOICE_AUDIO_GRANT_STORAGE_KEY } from "@t3tools/client-runtime/voice-input";
import type {
  JocaOverlayView,
  JocaShortcutFired,
  JocaShortcutSetResult,
  JocaVoiceShortcutAnswer,
  JocaVoiceShortcutAsk,
  KeybindingShortcut,
} from "@t3tools/contracts";

import { getMessages, msg } from "gt-react";

import type { MessageResolver } from "../../i18n/messages";
import { readLocalStorageValue } from "../../hooks/useLocalStorage";
import {
  ensureClientSettingsHydrated,
  getClientSettings,
  subscribeClientSettings,
  updateClientSettings,
} from "../../hooks/useSettings";
import { randomUUID } from "../../lib/utils";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { readCleanupGrant } from "../../speech/voiceConsent";
import { VoiceInputSession } from "../../speech/voiceInputSession";
import { localEnvironmentIdAtom } from "../../state/primaryEnvironment";
import { readPreparedConnection } from "../../state/session";
import { jocaAudioDoor } from "../audio/porta";
import { ponteDosAtalhos } from "../atalhos/ponte";
import { aoTravarTudo } from "../avisos/travar";
import { inPortuguese } from "../i18n";
import { isJocaAssistantWindow } from "../assistente/janela";
import { canClean, enqueue, recover } from "./fila";
import { keepPieces, pruneHistory, removeEntry } from "./historico";
import { followShortcutAsks } from "./pedidosDoAtalho";
import { desktop } from "./ponte";
import { capturePictures } from "./prints";

const voice = "joca.voice.global";
const escape: KeybindingShortcut = {
  key: "escape",
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  modKey: false,
};
const watchers = new Set<() => void>();
let registration: JocaShortcutSetResult | null = null;
export const readRegistration = () => registration;
export const watchRegistration = (listener: () => void) => {
  watchers.add(listener);
  return () => {
    watchers.delete(listener);
  };
};
type Text = Parameters<MessageResolver>[0];
type View = Omit<JocaOverlayView, "title">;
function indicator(sessionId: string) {
  let revision = 0;
  // Takes `msg()` texts: they get the language of the app when they reach the screen.
  return (title: Text, view: View = { closeAfterMs: 2400 }) => {
    const order = ++revision;
    void (async () => {
      const m = await getMessages();
      const text = (value: Text) => inPortuguese(m(value) ?? "");
      await desktop()?.janela.sync({
        sessionId,
        owner: "voice",
        revision: order,
        modes: ["voice"],
        target: null,
        paused: view.elapsedMs === undefined,
        view: {
          ...view,
          title: await text(title),
          ...(view.detail ? { detail: await text(view.detail) } : {}),
        },
      });
    })().catch(() => console.warn("[voice] overlay unavailable"));
  };
}
const warnHistory = () => indicator(randomUUID())(msg("Could not update dictation history"));
const prune = () => void pruneHistory().catch(warnHistory);

const kept = msg("The microphone disconnected. What you said until then was kept.");

/** Finishes what was cut short and says so: nobody is looking at the history. */
const retry = (stopped: () => boolean) =>
  void recover(stopped)
    .then((found) => {
      if (found && !stopped())
        indicator(randomUUID())(msg("Dictation recovered"), {
          detail: msg("The text is in the dictation history."),
          closeAfterMs: 5000,
        });
    })
    .catch(warnHistory);

function begin(id: string) {
  const bridge = desktop()!.vozFora;
  const keys = ponteDosAtalhos()!;
  const show = indicator(id);
  const started = performance.now();
  const settings = getClientSettings();
  const machine = appAtomRegistry.get(localEnvironmentIdAtom);
  const prepared = machine && readPreparedConnection(machine);
  const choice = readLocalStorageValue(VOICE_AUDIO_GRANT_STORAGE_KEY, null, AudioChoice);
  if (!machine || !prepared || !jocaAudioDoor.current?.opensTo(machine) || choice === "off") {
    show(msg("Check voice settings on this computer"));
    void bridge.release(id).catch(() => undefined);
    return null;
  }
  const grant = readCleanupGrant();
  const jobId = randomUUID();
  // With no box to paste in, the words are still transcribed and copied.
  const focus = bridge
    .focus(id)
    .catch(() => null)
    .then((found) => found ?? { focusToken: randomUUID(), app: "", pictures: false });
  const pieces = keepPieces(jobId);
  const session = new VoiceInputSession({
    prepared,
    grantId: null,
    cloudProvider: undefined,
    cloudModel: undefined,
  });
  let frames: ReturnType<typeof capturePictures> | undefined;
  let closed = false;
  let stopping = false;
  let queued = false;
  let interrupted = false;
  let lastLevel = 0;
  // Only the person cancelling throws words away. Everything else ends in stop() or fail().
  const timeout = setTimeout(() => void stop(), 15 * 60_000);
  const preparing = setTimeout(() => fail(msg("Microphone unavailable")), 15000);
  const finish = () => {
    closed = true;
    pieces.end();
    clearTimeout(timeout);
    clearTimeout(preparing);
    session.dispose();
    void keys.set({ command: "joca.capture.cancel", shortcut: null }).catch(() => undefined);
    if (!queued) {
      frames?.cancel();
      void focus.then((target) => bridge.release(target.focusToken)).catch(() => undefined);
    }
    if (current?.id === id) current = null;
  };
  function cancel() {
    if (closed || queued) return;
    session.cancel();
    finish();
    void removeEntry(jobId).catch(() => undefined);
    show(msg("Dictation cancelled"));
  }
  /** The recorder gave nothing back. Whatever was saved along the way is transcribed from there. */
  function fail(reason: Text) {
    if (closed || queued) return;
    session.cancel();
    finish();
    show(reason);
    retry(() => false);
  }
  const ready = keys
    .set({ command: "joca.capture.cancel", shortcut: escape })
    .then((result) => result.registered)
    .catch(() => false);
  show(msg("Starting microphone"), {});
  const running = (async () => {
    // Dictation still works when another program holds Esc; the shortcut ends it.
    const detail = (await ready) ? "" : msg("Esc is in use by another program.");
    if (closed) return;
    session.subscribe(() => {
      if (queued && session.state.phase === "idle" && !closed) return finish();
      if (session.state.phase !== "error" || closed) return;
      if (!queued) return fail(msg("Could not record. Check the microphone."));
      interrupted = true;
      finish();
      show(msg("Transcribing"), { detail: kept });
    });
    session.subscribeLevel(() => {
      const now = performance.now();
      const since = session.getSnapshot().recordingStartedAt;
      if (closed || stopping || !since || now - lastLevel < 100) return;
      lastLevel = now;
      show(msg("Dictating"), {
        detail,
        elapsedMs: Math.max(0, Date.now() - since),
        level: Math.max(0, Math.min(1, session.getActivity().level)),
      });
    });
    await session.start({
      ownerKey: id,
      persistent: true,
      label: null,
      open: null,
      acceptsDraft: () => false,
      commitDraft: () => undefined,
      readDraft: () => ({ text: "", selection: { start: 0, end: 0 } }),
      keepPcm: pieces.add,
      readContext: () => ({
        environmentId: machine,
        projectName: null,
        projectWords: [],
        clientSettings: {
          ...settings,
          jocaSpeechCleanupChatImage: false,
          speechTranslateToEnglish: false,
        },
        cleanup: canClean(grant),
        cleanupPrepared: null,
        partialText: false,
      }),
      queueRecording: async (recording) => {
        if (closed || !recording.samples.length) return;
        queued = true;
        const target = await focus;
        const image = frames?.finish().catch(() => undefined) ?? Promise.resolve(undefined);
        show(msg("Transcribing"), {});
        enqueue({
          machine,
          id: jobId,
          target,
          recording,
          image,
          grant,
          bridge,
          report: (outcome, warning) => {
            const text =
              outcome === "pasted"
                ? msg`Pasted in ${{ app: target.app }}`
                : outcome === "copied"
                  ? msg("Copied")
                  : warning === "silence"
                    ? msg("No speech heard")
                    : msg("Could not finish dictation");
            const detail =
              warning === "unsure"
                ? msg("Could not confirm the paste. Check the box before pasting.")
                : warning === "unrestored"
                  ? msg("What you had copied before could not be put back.")
                  : warning === "history"
                    ? msg("History unavailable")
                    : warning === "cleanup"
                      ? msg("Original transcript")
                      : warning === "receipt"
                        ? msg("Queue confirmation failed")
                        : outcome === "blocked"
                          ? msg("The recording is in the dictation history.")
                          : interrupted
                            ? kept
                            : outcome === "copied"
                              ? msg("Paste it where you want it.")
                              : "";
            show(text, { detail, closeAfterMs: 3200 });
          },
        });
      },
    });
    if (closed) return;
    clearTimeout(preparing);
    if (session.state.phase !== "recording") return fail(msg("Microphone unavailable"));
    show(msg("Dictating"), { detail, elapsedMs: 0, level: 0 });
    void focus.then((target) => {
      if (!closed && !stopping && canClean(grant))
        frames = capturePictures(bridge, target, settings, grant);
    });
  })().catch(() => fail(msg("Could not start dictation")));
  const stop = async () => {
    if (closed || stopping) return;
    stopping = true;
    await running;
    if (closed) return;
    await session.stop().catch(() => undefined);
    if (closed) return;
    if (queued) finish();
    else fail(msg("No recording"));
  };
  return {
    id,
    cancel,
    stop,
    started,
    mode: registration?.state.release === false ? "toggle" : settings.voiceShortcutMode,
  };
}

let current: ReturnType<typeof begin> = null;
export const start: JocaStart = () => {
  const keys = ponteDosAtalhos();
  const bridge = desktop()?.vozFora;
  if (!bridge || !keys || isJocaAssistantWindow) return;
  let disposed = false;
  let previous = "";
  let keeping = "";
  const stopDictating = () => void current?.stop();
  const pressed = ({ command, phase, sessionId }: JocaShortcutFired) => {
    if (command === "joca.capture.cancel" && phase === "down") current?.cancel();
    if (command !== voice) return;
    // The computer locked or the shortcut changed while it was held: not the person giving up.
    if (phase === "cancel") stopDictating();
    else if (phase === "down") {
      if (current) {
        stopDictating();
        void bridge.release(sessionId).catch(() => undefined);
      } else current = begin(sessionId);
    } else if (
      current?.id === sessionId &&
      (current.mode === "hold" ||
        (current.mode === "auto" && performance.now() - current.started >= 300))
    )
      void current.stop();
  };
  const sync = () => {
    const settings = getClientSettings();
    const keep = [settings.jocaVoiceHistoryDays, settings.jocaVoiceHistoryLimitMb].join();
    if (keeping !== keep) {
      keeping = keep;
      prune();
    }
    const shortcut = settings.jocaGlobalVoiceShortcut;
    const serialized = JSON.stringify(shortcut);
    if (previous === serialized) return;
    previous = serialized;
    stopDictating();
    void keys
      .set({ command: voice, shortcut })
      .then((result) => {
        if (disposed || previous !== serialized) return;
        registration = result;
        for (const listener of watchers) listener();
        if (shortcut && !result.registered)
          indicator(randomUUID())(msg("Voice shortcut unavailable. Choose another in Settings."));
      })
      .catch(() => indicator(randomUUID())(msg("Voice shortcut unavailable")));
  };
  /** A chat asked to change the keys, or which ones work: the computer's own answer goes back. */
  const answerChat = async ({
    requestId,
    change,
  }: JocaVoiceShortcutAsk): Promise<JocaVoiceShortcutAnswer> => {
    if (change !== undefined) {
      const { shortcut } = change;
      stopDictating();
      const result = await keys.set({ command: voice, shortcut });
      registration = result;
      for (const listener of watchers) listener();
      if (shortcut !== null && !result.registered) {
        return {
          requestId,
          active: result.state.active,
          problem: result.reason ?? "unavailable",
          suggestions: result.suggestions,
        };
      }
      previous = JSON.stringify(shortcut);
      await updateClientSettings({ jocaGlobalVoiceShortcut: shortcut });
    }
    return { requestId, active: registration?.state.active ?? null, suggestions: [] };
  };
  const stop = [keys.onFired(pressed), bridge.onStop(stopDictating), aoTravarTudo(stopDictating)];
  const timer = setInterval(prune, 3600000);
  const again = setInterval(() => retry(() => disposed), 5 * 60_000);
  void ensureClientSettingsHydrated()
    .then(() => {
      if (disposed) return;
      stop.push(subscribeClientSettings(sync));
      sync();
      stop.push(followShortcutAsks(answerChat));
    })
    .catch(() => indicator(randomUUID())(msg("Check voice settings")))
    // What is recovered follows the person's settings, not the ones the app comes with.
    .then(() => retry(() => disposed));
  return () => {
    disposed = true;
    stopDictating();
    clearInterval(timer);
    clearInterval(again);
    for (const off of stop) off();
    void keys.set({ command: voice, shortcut: null }).catch(() => undefined);
  };
};
