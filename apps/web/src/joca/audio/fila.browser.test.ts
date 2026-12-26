import { recordServerClock } from "@t3tools/client-runtime/clock";
import { EnvironmentId, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";

import { readComposerDraftPrompt, useComposerDraftStore } from "../../composerDraftStore";
import { jocaAudioStorage } from "./armazenamento";
import { startJocaAudio } from "./fila";
import { jocaAudioDoor } from "./porta";

const environmentId = EnvironmentId.make("env-a");
const chat = (name: string) =>
  ({ kind: "thread", environmentId, threadId: ThreadId.make(name) }) as const;

it("gives back what a closed page held, unless the box already opens with it", async () => {
  const [short, same] = [chat("short"), chat("same")];
  const { setPrompt } = useComposerDraftStore.getState();
  setPrompt(short, "simples");
  setPrompt(same, "sim\nsimples");
  localStorage.setItem(
    "joca:audio-held-text:v1",
    JSON.stringify([
      { id: "1", target: short, text: "sim" },
      { id: "2", target: same, text: "sim" },
    ]),
  );
  const stop = startJocaAudio();
  try {
    await vi.waitFor(() =>
      expect(localStorage.getItem("joca:audio-held-text:v1") ?? "[]").toBe("[]"),
    );
    expect(readComposerDraftPrompt(short)).toBe("sim\nsimples");
    expect(readComposerDraftPrompt(same)).toBe("sim\nsimples");
  } finally {
    stop();
  }
});

it("sends when it was said by the clock of the chat's machine", async () => {
  // That machine's clock runs a minute behind this one.
  const now = 1_800_000_000_000;
  recordServerClock(environmentId, {
    serverTimeMs: now - 60_000,
    requestedAtMs: now,
    receivedAtMs: now,
  });
  const stop = startJocaAudio();
  try {
    await jocaAudioDoor.current!.add(EnvironmentId.make("machine"), chat("clock"), {
      samples: new Float32Array(16),
      startedAt: now,
      options: {
        speechLanguage: "auto",
        speechTranslateToEnglish: false,
        speechCustomWords: [],
        speechRemoveFillerWords: false,
        speechSilenceFiltering: false,
      },
      cleanup: null,
      chat: undefined,
      draft: { text: "", selection: { start: 0, end: 0 } },
      editor: {} as never,
      direct: { modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "m" } },
      sent: null,
      submit: null,
    });
    const [stored] = await jocaAudioStorage.load();
    expect(JSON.parse(stored!).recording.saidAt).toBe(now - 60_000);
    await jocaAudioStorage.remove(JSON.parse(stored!).jobId);
  } finally {
    stop();
  }
});
