// The whole call, with an audio file in place of the microphone and invented data.
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { JOCA_AREA_TEXTS } from "@t3tools/client-runtime/joca/textos";
import {
  AssistantId,
  DEFAULT_READ_ALOUD_SETTINGS,
  type JocaOverlaySession,
  type JocaPermissionRequest,
  type JocaPermissionsSnapshot,
  type JocaPermissionVoiceInput,
  RunId,
  ThreadId,
  WS_METHODS,
} from "@t3tools/contracts";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { setLocale } from "gt-react";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

// The route loads it lazily, and its first transform outlasts a test.
import "~/components/ChatView";
import { useComposerDraftStore } from "~/composerDraftStore";
import { chooseAudioDestination } from "~/speech/voiceConsent";
import {
  answerRpc,
  blipConnection,
  dispatchedCommands,
  endThread,
  ENVIRONMENT_ID,
  installFakeEnvironment,
  rejectPendingCommand,
  threadWithHistory,
  updateThread,
  type FakeDriver,
  type FakeThread,
} from "../../../test/fakeEnvironment";
import frase from "../../../test/fixtures/voice/frase-curta.mp3?url";
import { openApp } from "../../../test/openApp";
import { act } from "../../../test/render";
import { criarTradutor } from "../i18n/dicionario";
import { definirTextoDoEcra } from "../i18n/texto";
import { readAloudController } from "../../speech/readAloud";
import { abrirConversaPorVoz, conversaPorVozAtiva, fecharConversaPorVoz } from "./estado";

/** Held by a test to keep the voice from being ready. */
const catalogo = vi.hoisted(() => ({ portao: Promise.resolve(), pedidos: 0 }));

/** The words the dictation model "hears", answered when the test says so. */
const ditado = vi.hoisted(() => ({
  pedidos: [] as Array<(texto: string) => void>,
  segundos: [] as number[],
  /** How sure the turn detector is that the sentence is over. */
  acabada: 1,
  /** Held by a test to keep the turn detector from answering. */
  detetor: Promise.resolve(),
  /** Why the computer cannot listen, when a test says it cannot. */
  semVoz: null as string | null,
  estados: 0,
}));

vi.mock("@t3tools/client-runtime/voice-input", async (importOriginal) => {
  const Effect = await import("effect/Effect");
  const actual = await importOriginal<typeof import("@t3tools/client-runtime/voice-input")>();
  return {
    ...actual,
    getEnvironmentSpeechStatus: () =>
      Effect.sync(() => {
        ditado.estados += 1;
        return ditado.semVoz === null
          ? {
              supported: true,
              state: "ready",
              supportsStreaming: false,
              supportsTranslation: false,
            }
          : { supported: false, reason: ditado.semVoz };
      }),
    requireCloudSpeechKey: () =>
      Effect.fail(
        new actual.VoiceTranscriptionError({
          code: "unavailable",
          message: "Add your OpenAI API key in Settings → Voice.",
        }),
      ),
    transcribeEnvironmentPcm: (_prepared: unknown, pcm: { s16le: Uint8Array }) =>
      Effect.promise(() => {
        ditado.segundos.push(pcm.s16le.byteLength / 32_000);
        return new Promise<{ text: string }>((ok, falha) =>
          ditado.pedidos.push((text) =>
            text === "(offline)" ? falha(new Error("offline")) : ok({ text }),
          ),
        );
      }),
    prepareEnvironmentTurn: () => Effect.void,
    detectEnvironmentTurn: () =>
      Effect.promise(async () => {
        await ditado.detetor;
        return { probability: ditado.acabada };
      }),
    getSpeechSynthesisModels: () =>
      Effect.promise(async () => {
        catalogo.pedidos += 1;
        await catalogo.portao;
        return { models: [] };
      }),
  };
});

// The socket is the only other fake layer.
vi.mock(
  "../../../../../packages/client-runtime/src/connection/driver.ts",
  async (importOriginal) => {
    const [actual, { fakeDriver }, Layer] = await Promise.all([
      importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
      import("../../../test/fakeEnvironment"),
      import("effect/Layer"),
    ]);
    return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
  },
);

// The permission requests the machine has open. Served for the whole file: a subscription one test
// opened stays for the next.
let abertos: ReadonlyArray<JocaPermissionRequest> = [];
const aOuvirPedidos = new Set<Queue.Queue<JocaPermissionsSnapshot>>();
const abrirPedidos = (requests: ReadonlyArray<JocaPermissionRequest>) => {
  abertos = requests;
  for (const fila of aOuvirPedidos) Queue.offerUnsafe(fila, { permissions: [], requests });
};
answerRpc(WS_METHODS.jocaPermissionsSubscribe, () =>
  Stream.unwrap(
    Effect.gen(function* () {
      const fila = yield* Queue.unbounded<JocaPermissionsSnapshot>();
      yield* Queue.offer(fila, { permissions: [], requests: abertos });
      aOuvirPedidos.add(fila);
      return Stream.fromQueue(fila);
    }),
  ),
);

/**
 * The app open on the first chat with the conversation listening, and an audio file as the
 * microphone. The system voice records what it is given in `ditas`.
 */
async function abrir(thread: FakeThread, ...outros: FakeThread[]) {
  return abrirCom({}, thread, ...outros);
}

async function abrirCom(
  servidor: Pick<NonNullable<Parameters<typeof installFakeEnvironment>[1]>, "holdCommand"> & {
    /** Why there is no listening: the person said no to the microphone, or there is no paid key. */
    readonly semOuvir?: "microfone" | "chave" | "maquina";
  },
  thread: FakeThread,
  ...outros: FakeThread[]
) {
  ditado.pedidos.length = 0;
  ditado.segundos.length = 0;
  catalogo.portao = Promise.resolve();
  catalogo.pedidos = 0;
  await using tudo = new AsyncDisposableStack();
  const som = tudo.adopt(new AudioContext(), (aberto) => aberto.close());
  const gravacao = await som.decodeAudioData(await (await fetch(frase)).arrayBuffer());
  let microfone: MediaStreamAudioDestinationNode | null = null;
  /** While true the voice keeps "reading", as a long reply would. */
  const voz = { segura: false };
  const ditas: string[] = [];
  ditado.acabada = 1;
  ditado.detetor = Promise.resolve();
  const { semOuvir, ...pedidosAoServidor } = servidor;
  ditado.semVoz = semOuvir === "maquina" ? "No speech model on this computer." : null;
  ditado.estados = 0;
  tudo.defer(() => {
    // The app unmounts with the conversation still on, which leaves its sentence being read.
    readAloudController.stop();
    vi.restoreAllMocks();
    chooseAudioDestination(null);
    sessionStorage.clear();
  });
  const microfones = vi
    .spyOn(navigator.mediaDevices, "getUserMedia")
    .mockImplementation(async () => {
      if (semOuvir === "microfone") throw new DOMException("Denied.", "NotAllowedError");
      microfone = som.createMediaStreamDestination();
      return microfone.stream;
    });
  vi.spyOn(window.speechSynthesis, "speak").mockImplementation((fala) => {
    ditas.push(fala.text);
    if (!voz.segura) queueMicrotask(() => fala.onend?.(new Event("end") as SpeechSynthesisEvent));
  });
  const calou = vi.spyOn(window.speechSynthesis, "cancel").mockImplementation(() => {});
  chooseAudioDestination(
    semOuvir === "chave"
      ? { kind: "cloud", provider: "openai", environmentId: ENVIRONMENT_ID }
      : { kind: "environment", environmentId: ENVIRONMENT_ID },
  );
  tudo.use(
    installFakeEnvironment([thread, ...outros], {
      acceptCommands: true,
      capabilities: { voiceTranscription: true, voicePcm16: true, cloudVoiceTranscription: true },
      ...pedidosAoServidor,
    }),
  );
  tudo.defer(fecharConversaPorVoz);
  const app = tudo.use(await openApp(`/${ENVIRONMENT_ID}/${thread.id}`));
  const pergunta = page.getByText(`${thread.id}: question 0`).first();
  await expect.element(pergunta).toBeVisible();
  // Audio only plays after the person touched the page.
  await pergunta.click();
  await som.resume();
  const ordens = vi.spyOn(MessagePort.prototype, "postMessage");
  await act(async () =>
    abrirConversaPorVoz(scopedThreadKey(scopeThreadRef(ENVIRONMENT_ID, thread.id))),
  );
  // The recording starts when its worklet is told to.
  if (!semOuvir)
    await expect.poll(() => ordens.mock.calls.some(([ordem]) => ordem === "start")).toBe(true);

  /** Plays the recording into the microphone. */
  const tocar = () => {
    const fonte = som.createBufferSource();
    fonte.buffer = gravacao;
    fonte.connect(microfone!);
    fonte.start();
  };
  const aberto = tudo.move();
  return {
    router: app.router,
    microfones,
    ditas,
    voz,
    calou,
    tocar,
    /** The microphone is pulled out. */
    perderMicrofone: () => {
      for (const pista of microfone!.stream.getTracks()) {
        pista.stop();
        pista.dispatchEvent(new Event("ended"));
      }
    },
    /** A steady tone as a voice whose loudness the test sets, from 0 (quiet) up. */
    tom: () => {
      const origem = som.createOscillator();
      const volume = som.createGain();
      volume.gain.value = 0;
      origem.connect(volume).connect(microfone!);
      origem.start();
      return (amplitude: number) => {
        volume.gain.value = amplitude;
      };
    },
    /** Lets sound and silence go by, on the audio's own clock. */
    passar: async (ms: number) => {
      const ate = som.currentTime + ms / 1_000;
      await expect.poll(() => som.currentTime, { timeout: ms + 3_000 }).toBeGreaterThan(ate);
    },
    /** Says it and waits for the box to hear it and close it. */
    falar: async () => {
      tocar();
      await expect.element(page.getByText("I'll send it when you pause")).toBeVisible();
      await expect
        .element(page.getByText("I'll send it when you pause"), { timeout: 8_000 })
        .not.toBeInTheDocument();
    },
    /** A new turn arrives with its reply, which the voice starts reading and does not finish. */
    aResponder: async () => {
      voz.segura = true;
      await act(async () => updateThread(threadWithHistory(thread.id, 2)));
      await expect.poll(() => ditas.length).toBeGreaterThan(0);
      await expect.element(page.getByText("Speaking")).toBeVisible();
    },
    [Symbol.asyncDispose]: async () => {
      // Sound still being written out would reach the next test's recogniser.
      await expect
        .poll(() => {
          const porResponder = ditado.pedidos.splice(0);
          for (const responder of porResponder) responder("");
          return porResponder.length;
        })
        .toBe(0);
      abrirPedidos([]);
      await aberto.disposeAsync();
    },
  };
}

const enviados = () =>
  dispatchedCommands().filter((command) => command.type === "message.dispatch");

/** What waits, unsent, in a chat's message box. It is emptied once read. */
function naCaixa(id: string) {
  const chat = scopeThreadRef(ENVIRONMENT_ID, ThreadId.make(id));
  return useComposerDraftStore.getState().getComposerDraft(chat)?.prompt ?? "";
}
const esvaziarCaixa = (id: string) =>
  useComposerDraftStore.getState().setPrompt(scopeThreadRef(ENVIRONMENT_ID, ThreadId.make(id)), "");

/** Answers whatever is being written out with `texto`, until `ate` holds. */
const escreverAte = (texto: string, ate: () => unknown) =>
  expect.poll(() => {
    for (const responder of ditado.pedidos.splice(0)) responder(texto);
    return ate();
  });

it("keeps what is said while a sentence is written out, sends one request and says it is on it", async () => {
  await using mesa = await abrir(threadWithHistory("voz", 1));

  await mesa.falar();
  await expect.poll(() => ditado.pedidos.length).toBe(1);
  // The first sentence is not written out yet, and the person goes on.
  await mesa.falar();
  ditado.pedidos[0]!("Vê o ficheiro de configuração");
  await expect.poll(() => ditado.pedidos.length).toBe(2);
  expect(enviados()).toEqual([]);
  ditado.pedidos[1]!("e corre os testes");

  await expect.poll(() => enviados().length).toBe(1);
  expect(enviados()[0]).toMatchObject({
    text: "🎙️ Vê o ficheiro de configuração e corre os testes",
    threadId: ThreadId.make("voz"),
  });
  await expect.poll(() => mesa.ditas, { timeout: 5_000 }).toEqual(["Let me check."]);
});

it("answers a simple question itself and stops the turn when told to", async () => {
  const chat = threadWithHistory("voz", 1);
  const aTrabalhar: FakeThread = {
    ...chat,
    runs: chat.runs.map((run) => ({
      ...run,
      id: RunId.make("voz-run-0"),
      status: "running",
      completedAt: null,
    })),
  };
  await using mesa = await abrir(aTrabalhar);
  // What the app says by itself follows the language, though none of it is on screen.
  definirTextoDoEcra(criarTradutor(JOCA_AREA_TEXTS));
  using _ingles = { [Symbol.dispose]: () => definirTextoDoEcra(() => null) };

  await mesa.falar();
  await expect.poll(() => ditado.pedidos.length).toBe(1);
  ditado.pedidos[0]!("Já acabaste?");
  await expect.poll(() => mesa.ditas).toEqual(["Ainda não. Ainda estou a tratar disso."]);

  await mesa.falar();
  await expect.poll(() => ditado.pedidos.length).toBe(2);
  ditado.pedidos[1]!("Pára.");
  // The same command as the chat's stop button, and nothing is sent to the agent.
  await expect
    .poll(() => dispatchedCommands().map((command) => command.type))
    .toContain("thread.stop");
  expect(enviados()).toEqual([]);
});

it("sends what was said over the reply, and only that, when writing it out takes long", async () => {
  await using mesa = await abrir(threadWithHistory("voz", 1));
  await mesa.aResponder();
  // The reply plays for a while before the person cuts in.
  await mesa.passar(3_000);

  mesa.tocar();
  await expect.poll(() => ditado.pedidos.length, { timeout: 8_000 }).toBe(1);
  // The words arrive only after the silence that would have closed the sentence.
  await mesa.passar(2_000);
  ditado.pedidos[0]!("Vê o ficheiro");

  await expect.poll(() => ditado.pedidos.length, { timeout: 8_000 }).toBe(2);
  // Not the whole time the reply was playing.
  expect(ditado.segundos[1]).toBeLessThan(5);
  ditado.pedidos[1]!("Vê o ficheiro");
  await expect.poll(() => enviados().map((command) => command.text)).toEqual(["🎙️ Vê o ficheiro"]);
});

it("judges a second sound over the reply together with the first", async () => {
  await using mesa = await abrir(threadWithHistory("voz", 1));
  await mesa.aResponder();
  // Each sound heard over the reply pauses it.
  const pausa = vi.spyOn(readAloudController, "pause");

  mesa.tocar();
  await expect.poll(() => ditado.pedidos.length, { timeout: 8_000 }).toBe(1);
  // Long enough for the first sound to have ended, and before the word on it arrives.
  await mesa.passar(1_800);
  mesa.tocar();
  // The word on the first one arrives once the second is heard, however late on a busy computer.
  await expect.poll(() => pausa.mock.calls.length, { timeout: 8_000 }).toBe(2);
  ditado.pedidos[0]!("");

  await expect.poll(() => ditado.pedidos.length, { timeout: 8_000 }).toBe(2);
  // Both sounds, from the start of the first.
  expect(ditado.segundos[1]).toBeGreaterThan(3.5);
});

/** The chat's replies replaced by `textos`, one per turn. */
function comRespostas(...textos: string[]): FakeThread {
  const chat = threadWithHistory("voz", textos.length);
  return {
    ...chat,
    items: chat.items.map((item) =>
      item.type === "assistant_message" ? { ...item, text: textos[item.ordinal >> 1]! } : item,
    ),
  };
}

const sair = (mesa: Awaited<ReturnType<typeof abrir>>) =>
  act(() =>
    mesa.router.navigate({
      to: "/$environmentId/$threadId",
      params: { environmentId: ENVIRONMENT_ID, threadId: ThreadId.make("outra") },
    }),
  );

it("goes on when the chat is left: it says where it is, reads the reply and hears", async () => {
  // The next reply is as long as the one on screen at the start, which the read mark falls back to.
  await using mesa = await abrir(comRespostas("Answer 0 for voz."), threadWithHistory("outra", 1));
  // In Portuguese the voice is looked for on the computer first; the answer is held.
  const { promise, resolve } = Promise.withResolvers<void>();
  catalogo.portao = promise;
  await act(() => setLocale("pt-PT"));
  await using _ingles = { [Symbol.asyncDispose]: () => setLocale("en") };
  await act(async () => updateThread(comRespostas("Answer 0 for voz.", "Answer 10 for voz.")));
  await expect.poll(() => catalogo.pedidos).toBeGreaterThan(0);
  await act(() => setLocale("en"));

  await sair(mesa);
  await expect.element(page.getByText(/^Voice conversation in /)).toBeVisible();
  await act(async () => resolve());
  await expect.poll(() => mesa.ditas).toEqual(["Answer 10 for voz."]);

  // The microphone did not close, and what is said still goes to the chat of the conversation.
  await mesa.falar();
  await expect.poll(() => ditado.pedidos.length).toBe(1);
  ditado.pedidos[0]!("Vê o ficheiro");
  await expect
    .poll(() => enviados().map((command) => command.threadId), { timeout: 5_000 })
    .toEqual(["voz"]);

  await page.getByRole("button", { name: "Open chat" }).click();
  await expect.element(page.getByText(/^Voice conversation in /)).not.toBeInTheDocument();
  expect(mesa.router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/voz`);
  await page.getByRole("button", { name: "End voice mode" }).click();
  expect(conversaPorVozAtiva()).toBeNull();
});

it("does not cut the reply being read when the chat is left", async () => {
  await using mesa = await abrir(threadWithHistory("voz", 1), threadWithHistory("outra", 1));
  await mesa.aResponder();
  const calar = mesa.calou.mock.calls.length;

  await sair(mesa);
  await expect.element(page.getByText(/^Voice conversation in /)).toBeVisible();
  await mesa.passar(300);
  expect(mesa.calou.mock.calls.length).toBe(calar);
});

it("shows what was said and sends a rewrite as a correction", async () => {
  await using mesa = await abrir(threadWithHistory("voz", 1));
  await mesa.falar();
  await expect.poll(() => ditado.pedidos.length).toBe(1);
  ditado.pedidos[0]!("Apaga a pasta");
  await expect.poll(() => enviados().length, { timeout: 5_000 }).toBe(1);
  const caixa = page.getByRole("region", { name: "Voice conversation" });
  // The chat shows the sent message too.
  await expect.element(caixa.getByText(/Apaga a pasta$/)).toBeVisible();

  await page.getByRole("button", { name: "Rewrite what you said" }).click();
  await page.getByRole("textbox", { name: "What you said" }).fill("Arquiva a pasta");
  await caixa.getByRole("button", { name: "Send", exact: true }).click();
  await expect
    .poll(() => enviados().map((command) => command.text), { timeout: 5_000 })
    .toEqual(["🎙️ Apaga a pasta", "🎙️ No, I meant: Arquiva a pasta"]);
});

it("closes the box for a rewrite when the person stops instead", async () => {
  await using mesa = await abrir(threadWithHistory("voz", 1));
  esvaziarCaixa("voz");
  await mesa.falar();
  await expect.poll(() => ditado.pedidos.length).toBe(1);
  ditado.pedidos[0]!("Apaga a pasta");
  await expect.poll(() => enviados().length, { timeout: 5_000 }).toBe(1);
  await mesa.aResponder();
  await page.getByRole("button", { name: "Rewrite what you said" }).click();
  const texto = page.getByRole("textbox", { name: "What you said" });
  await texto.fill("Arquiva a pasta");

  await page
    .getByRole("region", { name: "Voice conversation" })
    .getByRole("button", { name: "Stop", exact: true })
    .click();
  await expect.element(texto).not.toBeInTheDocument();
  // What was typed is not lost: it waits in the message box, unsent.
  await expect.poll(() => naCaixa("voz")).toBe("Arquiva a pasta");
  expect(enviados()).toHaveLength(1);
  esvaziarCaixa("voz");
});

it.each(["thread.archived", "thread.deleted"] as const)(
  "ends on %s from elsewhere, and nothing said before it follows",
  async (type) => {
    // Its own chat: the app remembers a deleted one for the rest of the file.
    const id = type === "thread.archived" ? "arquivado" : "apagado";
    await using mesa = await abrir(threadWithHistory(id, 1), threadWithHistory("outra", 1));
    const chat = scopeThreadRef(ENVIRONMENT_ID, ThreadId.make(id));
    const caixa = () => useComposerDraftStore.getState().getComposerDraft(chat)?.prompt ?? "";
    await sair(mesa);
    await expect.element(page.getByText(/^Voice conversation in /)).toBeVisible();
    await mesa.falar();
    await expect.poll(() => ditado.pedidos.length).toBe(1);

    await act(async () => endThread(ThreadId.make(id), type));
    await expect.poll(conversaPorVozAtiva).toBeNull();

    // The words arrive after it ended.
    ditado.pedidos.splice(0)[0]!("Vê o ficheiro");
    await expect.poll(caixa).toBe("Vê o ficheiro");
    expect(enviados()).toEqual([]);
    useComposerDraftStore.getState().setPrompt(chat, "");
  },
);

it("stays on through a dropped link", async () => {
  await using mesa = await abrir(threadWithHistory("voz", 1), threadWithHistory("outra", 1));
  await sair(mesa);
  await act(() => blipConnection());
  await mesa.passar(1_500);
  await expect.element(page.getByText(/^Voice conversation in /)).toBeVisible();
  expect(conversaPorVozAtiva()).not.toBeNull();
});

it("keeps the rewrite being typed when the chat is left", async () => {
  await using mesa = await abrir(threadWithHistory("voz", 1), threadWithHistory("outra", 1));
  await mesa.falar();
  await expect.poll(() => ditado.pedidos.length).toBe(1);
  ditado.pedidos[0]!("Apaga a pasta");
  await expect.poll(() => enviados().length, { timeout: 5_000 }).toBe(1);
  await page.getByRole("button", { name: "Rewrite what you said" }).click();
  await page.getByRole("textbox", { name: "What you said" }).fill("Arquiva a pasta");

  await sair(mesa);
  await expect.element(page.getByText(/^Voice conversation in /)).toBeVisible();
  await expect
    .element(page.getByRole("textbox", { name: "What you said" }))
    .toHaveValue("Arquiva a pasta");
  await page
    .getByRole("region", { name: "Voice conversation" })
    .getByRole("button", { name: "Send", exact: true })
    .click();
  await expect
    .poll(() => enviados().map((command) => command.text), { timeout: 5_000 })
    .toEqual(["🎙️ Apaga a pasta", "🎙️ No, I meant: Arquiva a pasta"]);
});

it("draws itself in the desktop app's small window and obeys its buttons", async () => {
  const sessoes: JocaOverlaySession[] = [];
  let carregar: (estado: unknown) => void = () => {};
  const janela = {
    sync: async (sessao: JocaOverlaySession) => void sessoes.push(sessao),
    onState: (ouvinte: (estado: unknown) => void) => {
      carregar = ouvinte;
      return () => {};
    },
  };
  Object.assign(window, { jocaDesktop: { janela } });
  using _semJanela = { [Symbol.dispose]: () => Reflect.deleteProperty(window, "jocaDesktop") };
  const chat = threadWithHistory("voz", 1);
  await using mesa = await abrir({
    ...chat,
    runs: chat.runs.map((run) => ({
      ...run,
      id: RunId.make("voz-run-0"),
      status: "running",
      completedAt: null,
    })),
  });
  const botao = (action: string) =>
    act(async () => carregar({ sessionId: sessoes.at(-1)!.sessionId, action }));

  await expect
    .poll(() => sessoes.at(-1)?.view.buttons?.map((b) => b.action))
    .toEqual(["mic", "stop", "open", "end"]);
  expect(sessoes.at(-1)).toMatchObject({ owner: "conversa", modes: ["live"], paused: false });

  await botao("mic");
  await expect.poll(() => sessoes.at(-1)?.paused).toBe(true);
  await botao("stop");
  await expect
    .poll(() => dispatchedCommands().map((command) => command.type))
    .toContain("thread.stop");
  await botao("end");
  await expect.poll(() => sessoes.at(-1)?.modes).toEqual([]);
  expect(conversaPorVozAtiva()).toBeNull();
  void mesa;
});

it("writes a sentence out from its first pause and only once", async () => {
  await using mesa = await abrir(threadWithHistory("voz", 1));
  mesa.tocar();
  await expect.poll(() => ditado.pedidos.length, { timeout: 8_000 }).toBe(1);
  // Asked while the sentence still waits to close.
  await expect.element(page.getByText("I'll send it when you pause")).toBeVisible();
  ditado.pedidos[0]!("Vê o ficheiro");

  await expect
    .poll(() => enviados().map((command) => command.text), { timeout: 5_000 })
    .toEqual(["🎙️ Vê o ficheiro"]);
  expect(ditado.pedidos.length).toBe(1);
});

it("answers a simple question and stops without waiting for the pause", async () => {
  const chat = threadWithHistory("voz", 1);
  await using mesa = await abrir({
    ...chat,
    runs: chat.runs.map((run) => ({
      ...run,
      id: RunId.make("voz-run-0"),
      status: "running",
      completedAt: null,
    })),
  });
  // Not sure the sentence is over, so any other one waits 2.5 s from here.
  ditado.acabada = 0;

  mesa.tocar();
  await expect.poll(() => ditado.pedidos.length, { timeout: 8_000 }).toBe(1);
  ditado.pedidos[0]!("Já acabaste?");
  await expect.poll(() => mesa.ditas, { timeout: 1_200 }).toHaveLength(1);

  // Past the window of that question, so this is a sentence of its own.
  await mesa.passar(3_000);
  mesa.tocar();
  await expect.poll(() => ditado.pedidos.length, { timeout: 8_000 }).toBe(2);
  ditado.pedidos[1]!("Pára.");
  await expect
    .poll(() => dispatchedCommands().map((command) => command.type), { timeout: 1_200 })
    .toContain("thread.stop");
  expect(enviados()).toEqual([]);
});

it("sends the whole sentence when the person goes on over the answer", async () => {
  await using mesa = await abrir(threadWithHistory("voz", 1));
  ditado.acabada = 0;
  // The answer is still playing when the person goes on.
  mesa.voz.segura = true;

  mesa.tocar();
  await expect.poll(() => ditado.pedidos.length, { timeout: 8_000 }).toBe(1);
  ditado.pedidos[0]!("Que horas são?");
  await expect.poll(() => mesa.ditas).toHaveLength(1);
  mesa.tocar();
  // What was heard over the answer, then the whole sentence from its start.
  await expect.poll(() => ditado.pedidos.length, { timeout: 8_000 }).toBe(2);
  ditado.pedidos[1]!("em Tóquio");
  await expect.poll(() => ditado.pedidos.length, { timeout: 8_000 }).toBe(3);
  expect(ditado.segundos[2]).toBeGreaterThan(2);
  ditado.pedidos[2]!("Que horas são em Tóquio?");

  await expect
    .poll(() => enviados().map((command) => command.text), { timeout: 8_000 })
    .toEqual(["🎙️ Que horas são em Tóquio?"]);
});

it("waits for the whole sentence when a quieter voice goes on while it is written out", async () => {
  await using mesa = await abrir(threadWithHistory("voz", 1));
  // Not sure the sentence is over, so it has the long pause.
  ditado.acabada = 0;
  const voz = mesa.tom();

  voz(0.3);
  await mesa.passar(1_000);
  voz(0);
  await expect.poll(() => ditado.pedidos.length).toBe(1);
  // Far quieter than the start, still a voice.
  voz(0.04);
  await mesa.passar(400);
  ditado.pedidos[0]!("Que horas são?");
  await mesa.passar(500);
  voz(0);
  // Not closed there: nothing was answered, nothing asked for again.
  expect(mesa.ditas).toEqual([]);
  expect(ditado.pedidos.length).toBe(1);

  await expect.poll(() => ditado.pedidos.length, { timeout: 8_000 }).toBe(2);
  ditado.pedidos[1]!("Que horas são em Tóquio?");
  await expect
    .poll(() => enviados().map((command) => command.text))
    .toEqual(["🎙️ Que horas são em Tóquio?"]);
});

it("keeps an answered question out of the sentence said after the answer", async () => {
  await using mesa = await abrir(threadWithHistory("voz", 1));
  ditado.acabada = 0;
  const voz = mesa.tom();

  voz(0.3);
  await mesa.passar(800);
  voz(0);
  await expect.poll(() => ditado.pedidos.length).toBe(1);
  ditado.pedidos[0]!("Que horas são?");
  await expect.poll(() => mesa.ditas).toHaveLength(1);
  await expect.element(page.getByText("Talk whenever you like")).toBeVisible();

  // At once, inside the pause the question would still have had.
  voz(0.3);
  await mesa.passar(800);
  voz(0);
  await expect.poll(() => ditado.pedidos.length).toBe(2);
  // Its own sound only, not the question's with it.
  expect(ditado.segundos[1]).toBeLessThan(2);
  ditado.pedidos[1]!("Então faz o commit");
  await expect
    .poll(() => enviados().map((command) => command.text), { timeout: 8_000 })
    .toEqual(["🎙️ Então faz o commit"]);
});

it("puts what has not left in the message box when the conversation is closed", async () => {
  await using mesa = await abrirCom(
    { holdCommand: (command) => command.type === "message.dispatch" },
    threadWithHistory("voz", 1),
  );
  const chat = scopeThreadRef(ENVIRONMENT_ID, ThreadId.make("voz"));
  const caixa = () => useComposerDraftStore.getState().getComposerDraft(chat)?.prompt ?? "";
  await mesa.falar();
  await expect.poll(() => ditado.pedidos.length).toBe(1);
  ditado.pedidos.splice(0)[0]!("Vê o ficheiro");
  await expect.poll(() => enviados().length).toBe(1);
  // The server refuses it, and the next try waits.
  await act(() => rejectPendingCommand("The server refused it."));

  await act(async () => fecharConversaPorVoz());

  await expect.poll(caixa).toBe("Vê o ficheiro");
  expect(sessionStorage.getItem("joca:voz:pedidos")).toBeNull();
  useComposerDraftStore.getState().setPrompt(chat, "");
});

const PEDIDO_DE_ENVIO: JocaPermissionRequest = {
  id: "request-send",
  assistantId: AssistantId.make("5b0d7f3a-2f6e-4a53-9a55-1c9a5f1f0b11"),
  threadId: ThreadId.make("voz"),
  threadEnvironmentId: null,
  capability: "send",
  target: "terminal",
  description: "Para: ana@exemplo.pt. gws gmail +send --to ana@exemplo.pt",
  reason: "permission",
  canAlways: true,
  byVoice: true,
  state: "open",
  createdAt: "2026-03-17T19:12:28.000Z",
  // Never in the past: a request that ran out is not read aloud.
  expiresAt: "2999-01-01T00:00:00.000Z",
};

it("says a permission request of this chat and takes a spoken «sim», never for money", async () => {
  const pedido = PEDIDO_DE_ENVIO;
  const compra: JocaPermissionRequest = {
    ...pedido,
    id: "request-buy",
    capability: "buy",
    target: "*",
    description: "Two tickets",
    reason: "purchase",
    canAlways: false,
    byVoice: false,
  };
  const respostas: JocaPermissionVoiceInput[] = [];
  using _voz = answerRpc(
    WS_METHODS.jocaPermissionDecideByVoice,
    (input: JocaPermissionVoiceInput) => {
      respostas.push(input);
      abrirPedidos([]);
      return Effect.succeed({ request: { ...pedido, state: "approved" } });
    },
  );
  await using mesa = await abrir(threadWithHistory("voz", 1));
  const dizer = async (texto: string) => {
    await mesa.passar(300);
    await mesa.falar();
    await expect.poll(() => ditado.pedidos.length).toBe(1);
    ditado.pedidos.splice(0)[0]!(texto);
  };

  await act(async () => abrirPedidos([pedido]));
  // Who asks and for what, who receives it; the command itself stays in the chat.
  await expect
    .poll(() => mesa.ditas, { timeout: 8_000 })
    .toEqual([
      "The assistant wants to send messages. Para: ana@exemplo.pt. It's in the chat. Do you approve it, just this once?",
    ]);
  await dizer("Sim.");
  await expect
    .poll(() => respostas, { timeout: 5_000 })
    .toEqual([{ requestId: "request-send", decision: "once", threadId: ThreadId.make("voz") }]);
  await expect.poll(() => mesa.ditas.at(-1), { timeout: 8_000 }).toBe("Approved, just this once.");

  await act(async () => abrirPedidos([compra]));
  await expect
    .poll(() => mesa.ditas.at(-1), { timeout: 8_000 })
    .toContain("only approved on screen");
  await dizer("Sim.");
  await expect
    .poll(() => mesa.ditas.at(-1), { timeout: 5_000 })
    .toBe("Confirm that one on screen.");
  expect(respostas).toHaveLength(1);
  expect(enviados()).toEqual([]);
});

it.each(["another reading replaced", "the person stopped"] as const)(
  "takes no «sim» for a request whose reading %s",
  async (como) => {
    const respostas: JocaPermissionVoiceInput[] = [];
    using _voz = answerRpc(
      WS_METHODS.jocaPermissionDecideByVoice,
      (input: JocaPermissionVoiceInput) => {
        respostas.push(input);
        return Effect.succeed({ request: { ...PEDIDO_DE_ENVIO, state: "approved" } });
      },
    );
    await using mesa = await abrir(threadWithHistory("voz", 1));
    const pedidoDito = () => mesa.ditas.filter((dita) => dita.startsWith("The assistant wants"));
    mesa.voz.segura = true;
    await act(async () => abrirPedidos([PEDIDO_DE_ENVIO]));
    await expect.poll(() => pedidoDito().length, { timeout: 8_000 }).toBe(1);
    if (como === "another reading replaced") {
      await act(async () => {
        void readAloudController.start("outra", "Outra leitura.", {
          ...DEFAULT_READ_ALOUD_SETTINGS,
          provider: "system",
        });
      });
      await expect.poll(() => mesa.ditas.at(-1)).toBe("Outra leitura.");
    }
    await act(async () => readAloudController.stop());
    mesa.voz.segura = false;

    await mesa.passar(300);
    await mesa.falar();
    await expect.poll(() => ditado.pedidos.length).toBe(1);
    ditado.pedidos.splice(0)[0]!("Sim.");
    // Asked again, and nothing approved.
    await expect.poll(() => pedidoDito().length, { timeout: 8_000 }).toBe(2);
    expect(respostas).toEqual([]);
  },
);

it("shares the window the person picks and sends its picture only when it says something new", async () => {
  // The desktop app, with a canvas in place of the window it captures.
  const tela = document.createElement("canvas");
  tela.width = 640;
  tela.height = 360;
  const pincel = tela.getContext("2d")!;
  let cor = "#2563eb";
  const pintar = () => {
    pincel.fillStyle = cor;
    pincel.fillRect(0, 0, tela.width, tela.height);
  };
  pintar();
  const repintar = window.setInterval(pintar, 100);
  const partilhas: boolean[] = [];
  const sessoes: JocaOverlaySession[] = [];
  let ecrasMudaram = false;
  const ecra = {
    choose: async () => ({
      sources: [
        { id: "window:1:0", name: "Notas", kind: "window" },
        { id: "window:2:0", name: "1Password", kind: "window" },
      ],
      region: null,
    }),
    armSource: async () => true,
    recover: async () => [],
    onState: () => () => {},
    share: async (on: boolean) => {
      partilhas.push(on);
      return true;
    },
    look: async () => ({
      tapar: [],
      ponteiro: { x: 0.5, y: 0.5 },
      proibido: ecrasMudaram,
      ...(ecrasMudaram ? { ecrasMudaram } : {}),
    }),
  };
  const janela = {
    sync: async (sessao: JocaOverlaySession) => void sessoes.push(sessao),
    onState: () => () => {},
  };
  Object.assign(window, { jocaDesktop: { ecra, janela } });
  using _semDesktop = {
    [Symbol.dispose]: () => {
      window.clearInterval(repintar);
      Reflect.deleteProperty(window, "jocaDesktop");
    },
  };
  vi.spyOn(navigator.mediaDevices, "getDisplayMedia").mockImplementation(async () =>
    tela.captureStream(10),
  );
  // The server keeps a message's pictures before the message itself.
  using _guardadas = answerRpc(
    WS_METHODS.assetsPersistChatAttachments,
    (input: { attachments: ReadonlyArray<{ dataUrl: string; name: string }> }) =>
      Effect.succeed({
        attachments: input.attachments.map(({ dataUrl: _dataUrl, ...imagem }) => ({
          ...imagem,
          id: `guardada-${imagem.name}`,
        })),
      }),
  );
  await using mesa = await abrir(threadWithHistory("ecra", 1));
  const dizer = async (texto: string) => {
    const antes = ditado.pedidos.length;
    await mesa.falar();
    await expect.poll(() => ditado.pedidos.length).toBeGreaterThan(antes);
    ditado.pedidos.at(-1)!(texto);
  };
  const daLinha = () => sessoes.filter((sessao) => sessao.owner === "partilha").at(-1);
  // The test page has no styles: the dialog's backdrop sits over its own buttons.
  const carregarEm = async (nome: string) => {
    const botao = page.getByRole("button", { name: nome, exact: true });
    await expect.element(botao).toBeInTheDocument();
    await act(async () => (botao.element() as HTMLElement).click());
  };

  // Nothing is shared until the person picks it, and a password manager is never offered.
  expect(daLinha()).toBeUndefined();
  await page.getByRole("button", { name: "Share your screen" }).click();
  await carregarEm("Window");
  await expect.element(page.getByRole("button", { name: "Notas" })).toBeVisible();
  await expect.element(page.getByText("1Password")).not.toBeInTheDocument();
  await carregarEm("Notas");
  await carregarEm("Share screen");
  await expect.element(page.getByText("Sharing your screen: Notas")).toBeVisible();
  await expect.poll(() => daLinha()?.view.buttons?.map((b) => b.action)).toEqual(["end"]);
  expect(partilhas).toEqual([true]);

  await dizer("O que é isto?");
  await expect.poll(() => enviados().length, { timeout: 5_000 }).toBe(1);
  expect(enviados()[0]).toMatchObject({
    text: "🎙️ O que é isto?\n\n[Shared screen attached; the last picture is how it looks now.] [The circle marks the pointer.]",
    attachments: [{ type: "image", mimeType: "image/jpeg" }],
  });

  // The same picture does not go again.
  await dizer("Qual é a capital?");
  await expect.poll(() => enviados().length, { timeout: 5_000 }).toBe(2);
  expect(enviados()[1]).toMatchObject({ text: "🎙️ Qual é a capital?", attachments: [] });

  cor = "#dc2626";
  await dizer("Repara no resultado");
  await expect.poll(() => enviados().length, { timeout: 5_000 }).toBe(3);
  expect(enviados()[2]).toMatchObject({ attachments: [{ type: "image" }] });

  await page.getByRole("button", { name: "Stop sharing" }).click();
  await expect.poll(() => daLinha()?.modes).toEqual([]);
  expect(partilhas).toEqual([true, false]);
  await expect.element(page.getByText("Sharing your screen: Notas")).not.toBeInTheDocument();

  // A screen plugged in or rescaled ends it, says why, and no picture goes.
  await carregarEm("Share your screen");
  await carregarEm("Window");
  await carregarEm("Notas");
  await carregarEm("Share screen");
  await expect.poll(() => partilhas).toEqual([true, false, true]);
  ecrasMudaram = true;
  await expect.poll(() => partilhas, { timeout: 5_000 }).toEqual([true, false, true, false]);
  await expect.element(page.getByText("Your screens changed. Share again to go on.")).toBeVisible();
  await expect.element(page.getByText("Sharing your screen: Notas")).not.toBeInTheDocument();
  ecrasMudaram = false;

  // Ending the conversation ends the sharing too.
  await carregarEm("Share your screen");
  await carregarEm("Window");
  await carregarEm("Notas");
  await carregarEm("Share screen");
  await expect.poll(() => partilhas).toEqual([true, false, true, false, true]);
  await carregarEm("End voice mode");
  await expect.poll(() => partilhas).toEqual([true, false, true, false, true, false]);
  await expect.poll(() => daLinha()?.modes).toEqual([]);
});

/** The desktop app's computer control: what the page tells it, and its «Talk» button. */
function computadorEmUso() {
  const ouvido: string[] = [];
  let carregar: (threadId: unknown) => void = () => {};
  const controlo = {
    shortcutChanged: async () => {},
    voice: async (heard: string) => void ouvido.push(heard),
    onTalk: (listener: (threadId: unknown) => void) => {
      carregar = listener;
      return () => {};
    },
  };
  Object.assign(window, { jocaDesktop: { controlo } });
  return {
    ouvido,
    falar: (threadId: string) => act(async () => carregar(threadId)),
    [Symbol.dispose]: () => void Reflect.deleteProperty(window, "jocaDesktop"),
  };
}

it("holds the computer while what was said is on its way to the chat", async () => {
  using computador = computadorEmUso();
  await using mesa = await abrirCom(
    { holdCommand: (command) => command.type === "message.dispatch" },
    threadWithHistory("presa", 1),
  );
  await mesa.falar();
  await expect.poll(() => ditado.pedidos.length).toBe(1);
  // A sound is not words: it holds nothing.
  expect(computador.ouvido).toEqual([]);
  ditado.pedidos.splice(0)[0]!("Não, à direita");
  await expect.poll(() => enviados().length).toBe(1);
  await mesa.passar(500);
  expect(computador.ouvido.at(-1)).toBe("hold");

  // The request leaves the queue of its chat, so no later test waits behind it.
  await act(() => rejectPendingCommand("The server refused it."));
  await act(async () => fecharConversaPorVoz());
  await expect.poll(() => computador.ouvido.at(-1)).toBe("release");
  useComposerDraftStore
    .getState()
    .setPrompt(scopeThreadRef(ENVIRONMENT_ID, ThreadId.make("presa")), "");
});

it("lets the computer go once the chat has what was said", async () => {
  using computador = computadorEmUso();
  await using mesa = await abrir(threadWithHistory("voz", 1));
  await mesa.falar();
  await expect.poll(() => ditado.pedidos.length).toBe(1);
  ditado.pedidos.splice(0)[0]!("Não, à direita");
  await expect.poll(() => enviados().length).toBe(1);
  await expect.poll(() => computador.ouvido.at(-1)).toBe("release");
  expect(computador.ouvido).toContain("hold");
  expect(computador.ouvido).not.toContain("stop");
});

it("stops the computer at the first pause, before the turn detector answers", async () => {
  using computador = computadorEmUso();
  const { promise, resolve } = Promise.withResolvers<void>();
  using _detetor = { [Symbol.dispose]: () => resolve() };
  await using mesa = await abrir(threadWithHistory("voz", 1));
  ditado.detetor = promise;
  mesa.tocar();
  await expect.poll(() => ditado.pedidos.length, { timeout: 8_000 }).toBe(1);
  ditado.pedidos.splice(0)[0]!("Pára.");
  // The sentence would only close 2.5 s later.
  await expect.poll(() => computador.ouvido, { timeout: 1_000 }).toContain("stop");
});

it("stops the computer too when «para» alone turns out to be the whole sentence", async () => {
  using computador = computadorEmUso();
  await using mesa = await abrir(threadWithHistory("voz", 1));
  await mesa.falar();
  await expect.poll(() => ditado.pedidos.length).toBe(1);
  // Also "for": only the turn detector can tell, so the first pause does not decide.
  ditado.pedidos.splice(0)[0]!("Para.");
  await expect.poll(() => computador.ouvido).toContain("stop");
});

it("says nothing to the computer about noise or its own voice coming back", async () => {
  using computador = computadorEmUso();
  await using mesa = await abrir(threadWithHistory("voz", 1));
  await mesa.falar();
  await expect.poll(() => ditado.pedidos.length).toBe(1);
  ditado.pedidos.splice(0)[0]!("");

  await mesa.aResponder();
  mesa.tocar();
  await expect.poll(() => ditado.pedidos.length, { timeout: 8_000 }).toBe(1);
  ditado.pedidos.splice(0)[0]!("The width is now clamp, so the layout no longer jumps.");
  await mesa.passar(3_000);
  expect(computador.ouvido).toEqual([]);
});

it("stops the computer on «pára» while a request waits for a spoken answer, and approves nothing", async () => {
  using computador = computadorEmUso();
  const respostas: JocaPermissionVoiceInput[] = [];
  using _voz = answerRpc(
    WS_METHODS.jocaPermissionDecideByVoice,
    (input: JocaPermissionVoiceInput) => {
      respostas.push(input);
      return Effect.succeed({ request: { ...PEDIDO_DE_ENVIO, state: "approved" } });
    },
  );
  await using mesa = await abrir(threadWithHistory("voz", 1));
  await act(async () => abrirPedidos([PEDIDO_DE_ENVIO]));
  await expect.poll(() => mesa.ditas, { timeout: 8_000 }).toHaveLength(1);
  await mesa.passar(300);
  await mesa.falar();
  await expect.poll(() => ditado.pedidos.length).toBe(1);
  ditado.pedidos.splice(0)[0]!("Pára.");
  await expect.poll(() => computador.ouvido).toContain("stop");
  await mesa.passar(1_000);
  expect(respostas).toEqual([]);
  expect(enviados()).toEqual([]);
});

it("opens the conversation with the chat using the computer, on «Talk»", async () => {
  using computador = computadorEmUso();
  await using mesa = await abrir(threadWithHistory("voz", 1), threadWithHistory("outra", 1));
  await computador.falar("outra");
  expect(conversaPorVozAtiva()).toBe(
    scopedThreadKey(scopeThreadRef(ENVIRONMENT_ID, ThreadId.make("outra"))),
  );
  void mesa;
});

/** The catalogue of voices, held: in Portuguese the voice is looked for there before it speaks. */
function segurarVoz() {
  const { promise, resolve } = Promise.withResolvers<void>();
  catalogo.portao = promise;
  return resolve;
}
const emPortugues = () => act(() => setLocale("pt-PT"));
const emIngles = () => act(() => setLocale("en"));
const calarPeloBotao = () =>
  page
    .getByRole("region", { name: "Voice conversation" })
    .getByRole("button", { name: "Stop", exact: true })
    .click();

it("says the notice asked for while an older piece of the reply still waits for its voice", async () => {
  await using mesa = await abrir(threadWithHistory("voz", 1));
  await using _ingles = { [Symbol.asyncDispose]: () => emIngles() };
  const antiga = segurarVoz();
  await emPortugues();
  await act(async () => updateThread(threadWithHistory("voz", 2)));
  await expect.poll(() => catalogo.pedidos).toBe(1);
  await emIngles();
  await calarPeloBotao();

  const nova = segurarVoz();
  await emPortugues();
  await act(async () => abrirPedidos([PEDIDO_DE_ENVIO]));
  await expect.poll(() => catalogo.pedidos).toBe(2);
  await act(async () => antiga());
  await mesa.passar(300);
  await act(async () => nova());
  await expect.poll(() => mesa.ditas).toEqual([expect.stringContaining("ana@exemplo.pt")]);
});

it("never starts an older notice over a newer one", async () => {
  await using mesa = await abrir(threadWithHistory("voz", 1));
  await using _ingles = { [Symbol.asyncDispose]: () => emIngles() };
  mesa.voz.segura = true;
  const antiga = segurarVoz();
  await emPortugues();
  await act(async () => abrirPedidos([PEDIDO_DE_ENVIO]));
  await expect.poll(() => catalogo.pedidos).toBe(1);
  await emIngles();
  await calarPeloBotao();

  const nova = segurarVoz();
  await emPortugues();
  await act(async () =>
    abrirPedidos([
      { ...PEDIDO_DE_ENVIO, id: "request-other", description: "Para: rui@exemplo.pt" },
    ]),
  );
  await expect.poll(() => catalogo.pedidos).toBe(2);
  await act(async () => nova());
  await expect.poll(() => mesa.ditas).toHaveLength(1);
  await act(async () => antiga());
  await mesa.passar(300);
  expect(mesa.ditas).toEqual([expect.stringContaining("rui@exemplo.pt")]);
});

it("puts a sentence cut off by closing in the message box, with the one before, and sends nothing", async () => {
  await using mesa = await abrir(threadWithHistory("meio", 1));
  await mesa.falar();
  await expect.poll(() => ditado.pedidos.length).toBe(1);
  // The first sentence is not written out yet, and the person is in the middle of the second.
  mesa.tocar();
  await expect.element(page.getByText("I'll send it when you pause")).toBeVisible();
  await act(async () => fecharConversaPorVoz());
  // One recording is written out at a time.
  ditado.pedidos.splice(0)[0]!("Vê o ficheiro");
  await expect.poll(() => ditado.pedidos.length).toBe(1);
  ditado.pedidos.splice(0)[0]!("e corre os");

  await expect.poll(() => naCaixa("meio")).toBe("Vê o ficheiro e corre os");
  expect(enviados()).toEqual([]);
  esvaziarCaixa("meio");
});

it("puts a sentence cut off by a lost microphone in the message box, and sends nothing", async () => {
  await using mesa = await abrir(threadWithHistory("sem-micro", 1));
  await mesa.falar();
  await expect.poll(() => ditado.pedidos.length).toBe(1);
  mesa.tocar();
  await expect.element(page.getByText("I'll send it when you pause")).toBeVisible();
  mesa.perderMicrofone();
  ditado.pedidos.shift()!("Vê o ficheiro");
  await escreverAte("e corre os", () => naCaixa("sem-micro")).toBe("Vê o ficheiro e corre os");
  await mesa.passar(2_000);
  expect(enviados()).toEqual([]);
  esvaziarCaixa("sem-micro");
});

it("says so when a sentence cut off by closing cannot be written out", async () => {
  await using mesa = await abrir(threadWithHistory("sem-rede", 1));
  mesa.tocar();
  await expect.element(page.getByText("I'll send it when you pause")).toBeVisible();
  await act(async () => fecharConversaPorVoz());
  await expect.poll(() => ditado.pedidos.length).toBe(1);
  ditado.pedidos.splice(0)[0]!("(offline)");
  await expect.element(page.getByText("Could not write out what you said")).toBeVisible();
});

it("keeps what was said over the reply when the conversation closes before it is judged", async () => {
  await using mesa = await abrir(threadWithHistory("por-cima", 1));
  await mesa.aResponder();
  // Longer than a cough, shorter than what cuts in without being judged.
  const voz = mesa.tom();
  voz(0.8);
  await mesa.passar(900);
  voz(0);
  await expect.poll(() => ditado.pedidos.length, { timeout: 8_000 }).toBe(1);
  await act(async () => fecharConversaPorVoz());

  await escreverAte("Vê o ficheiro", () => naCaixa("por-cima")).toBe("Vê o ficheiro");
  expect(enviados()).toEqual([]);
  esvaziarCaixa("por-cima");
});

it("raises no alarm when a sound that was never judged cannot be written out", async () => {
  await using mesa = await abrir(threadWithHistory("ruido", 1));
  await mesa.aResponder();
  const voz = mesa.tom();
  voz(0.8);
  await mesa.passar(900);
  voz(0);
  await expect.poll(() => ditado.pedidos.length, { timeout: 8_000 }).toBe(1);
  await act(async () => fecharConversaPorVoz());
  // The one being judged, then the one the closing asks for.
  for (let pedido = 0; pedido < 2; pedido += 1) {
    await expect.poll(() => ditado.pedidos.length, { timeout: 8_000 }).toBe(1);
    await act(async () => ditado.pedidos.shift()!("(offline)"));
  }
  await mesa.passar(1_000);
  expect(page.getByText("Could not write out what you said").query()).toBeNull();
});

it("keeps the rewrite being typed in the message box when the conversation is closed", async () => {
  await using mesa = await abrir(threadWithHistory("rascunho", 1));
  await mesa.falar();
  await expect.poll(() => ditado.pedidos.length).toBe(1);
  ditado.pedidos.splice(0)[0]!("Apaga a pasta");
  await expect.poll(() => enviados().length, { timeout: 5_000 }).toBe(1);
  await page.getByRole("button", { name: "Rewrite what you said" }).click();
  await page.getByRole("textbox", { name: "What you said" }).fill("Arquiva a pasta");

  await page.getByRole("button", { name: "End voice mode" }).click();
  await expect.poll(() => naCaixa("rascunho")).toBe("Arquiva a pasta");
  expect(enviados()).toHaveLength(1);
  esvaziarCaixa("rascunho");
});

it.each([
  ["microfone", /^Microphone access is required/],
  ["chave", /^Add your OpenAI API key in Settings/],
  ["maquina", "No speech model on this computer."],
] as const)(
  "says once why it cannot listen and does not try again: %s",
  async (semOuvir, porque) => {
    await using mesa = await abrirCom({ semOuvir }, threadWithHistory("voz", 1));
    const caixa = page.getByRole("region", { name: "Voice conversation" });
    await expect.element(caixa.getByText(porque)).toBeVisible();
    await expect.element(caixa.getByRole("button", { name: "Try again" })).toBeVisible();
    const microfones = mesa.microfones.mock.calls.length;
    const estados = ditado.estados;
    // Past the first two waits between retries.
    await mesa.passar(3_500);
    expect(mesa.microfones.mock.calls.length).toBe(microfones);
    expect(ditado.estados).toBe(estados);
  },
);

it("keeps the rewrite when the minute for it runs out", async () => {
  await using mesa = await abrir(threadWithHistory("minuto", 1));
  await mesa.falar();
  await expect.poll(() => ditado.pedidos.length).toBe(1);
  ditado.pedidos.splice(0)[0]!("Apaga a pasta");
  await expect.poll(() => enviados().length, { timeout: 5_000 }).toBe(1);
  // A second sentence is still being written out, so it waits for the correction.
  await mesa.falar();
  await expect.poll(() => ditado.pedidos.length).toBe(1);
  await page.getByRole("button", { name: "Rewrite what you said" }).click();
  const texto = page.getByRole("textbox", { name: "What you said" });
  await texto.fill("Arquiva a pasta");

  const agora = performance.now.bind(performance);
  vi.spyOn(performance, "now").mockImplementation(() => agora() + 61_000);
  ditado.pedidos.splice(0)[0]!("e corre os testes");
  await expect.element(texto).not.toBeInTheDocument();
  await expect.poll(() => naCaixa("minuto")).toBe("Arquiva a pasta");
  esvaziarCaixa("minuto");
});
