import type { PedidoPorVoz } from "@t3tools/shared/jocaConversa";
import { DEFAULT_CLIENT_SETTINGS, type ReadAloudSettings } from "@t3tools/contracts";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import type { ReadAloudController } from "../../readAloud.ts";
import { type ChatDaConversaPorVoz, criarConversaPorVoz, MicrofoneRecusado } from "./conversa.ts";
import { ConnectionBlockedError, ConnectionTransientError } from "../../connection/model.ts";
import { RemoteEnvironmentAuthFetchError } from "../../rpc/http.ts";
import { criarOuvido } from "./ouvido.ts";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(0);
});
afterEach(() => vi.useRealTimers());

function preparar({
  ecoCancelado = true,
  transcrever = async () => "vê o ficheiro",
  definicoes = async () => DEFAULT_CLIENT_SETTINGS.readAloud,
  ligar = async () => ({ ecoCancelado }),
  /** The queue already handed the text to the box: the sound cannot be taken back. */
  tarde = false,
}: {
  readonly ecoCancelado?: boolean;
  readonly transcrever?: () => Promise<string>;
  readonly definicoes?: (para: "aviso" | "resposta") => Promise<ReadAloudSettings>;
  readonly ligar?: () => Promise<{ readonly ecoCancelado: boolean }>;
  readonly tarde?: boolean;
} = {}) {
  const enviados: string[] = [];
  const devolvidos: string[] = [];
  const audios: Uint8Array[] = [];
  const respostas: string[] = [];
  const lidos: string[] = [];
  let estado = { id: null as string | null, status: "idle" };
  let acabar = () => {};
  const voz = {
    start: (id: string, texto: string) => {
      // As the real one: a new reading ends the one before.
      acabar();
      lidos.push(texto);
      estado = { id, status: "playing" };
      return new Promise<void>((resolve) => {
        acabar = () => {
          estado = { id: null, status: "idle" };
          resolve();
        };
      });
    },
    stop: () => acabar(),
    pause: () => {},
    resume: async () => {},
    getSnapshot: () => estado,
  } as unknown as ReadAloudController;
  const chat: { -readonly [K in keyof ChatDaConversaPorVoz]: ChatDaConversaPorVoz[K] } = {
    aTrabalhar: false,
    turno: "antes",
    resposta: "",
    pergunta: null,
    permissao: null,
    corrida: null,
    itens: [],
    podeParar: false,
  };
  const desligar = vi.fn();
  const abrirMicrofone = vi.fn(ligar);
  const largarSom = vi.fn();
  const escrever = vi.fn(transcrever);
  let relogio = 0;
  const avancar = async (ms: number) => {
    relogio += ms;
    await vi.advanceTimersByTimeAsync(ms);
  };
  const conversa = criarConversaPorVoz({
    chave: "chat",
    agora: () => relogio,
    chat: () => chat,
    ouvido: criarOuvido({
      transcrever: escrever,
      pago: () => true,
      repetivel: () => false,
      detetar: () => null,
    }),
    microfone: { ligar: abrirMicrofone, desligar },
    largarSom,
    voz,
    definicoes,
    frase: (frase) => (frase.tipo === "permissao" ? `pede ${frase.pedido.detalhe}` : frase.tipo),
    noChat: () => "Está no chat.",
    queriaDizer: (texto) => `Não, queria dizer: ${texto}`,
    enviar: async (texto) => void enviados.push(texto),
    recolherPedidos: () => {},
    largarPedidos: () => {},
    responderPermissao: async (_, decisao) => (respostas.push(decisao), true),
    pararTrabalho: () => {},
    devolver: (texto) => devolvidos.push(texto),
    guardarAudio: (audio) => {
      audios.push(audio);
      return async () => {
        if (tarde) return false;
        audios.splice(audios.indexOf(audio), 1);
        return true;
      };
    },
    avisar: () => {},
  });
  /** `ms` of sound at a volume, as a microphone hands it over. */
  const passar = async (ms: number, volume: number) => {
    for (let t = 0; t < ms; t += 50) {
      conversa.receber(new Float32Array(800).fill(volume));
      await avancar(50);
    }
  };
  const falar = () => passar(1_000, 0.2);
  const calar = () => passar(2_500, 0);
  return {
    conversa,
    chat,
    enviados,
    devolvidos,
    audios,
    respostas,
    lidos,
    desligar,
    abrirMicrofone,
    largarSom,
    escrever,
    avancar,
    acabarDeLer: async () => {
      acabar();
      await avancar(200);
    },
    passar,
    falar,
    calar,
  };
}

const abrir = async (ambiente: ReturnType<typeof preparar>) => {
  ambiente.conversa.iniciar();
  await ambiente.avancar(100);
};

it("sends a sentence once, when the person stops talking", async () => {
  const a = preparar();
  await abrir(a);
  await a.falar();
  expect(a.enviados).toEqual([]);
  await a.calar();
  expect(a.enviados).toEqual(["vê o ficheiro"]);
  await a.passar(5_000, 0);
  expect(a.enviados).toHaveLength(1);
});

it("puts what was being said in the box when the phone is interrupted, and sends nothing", async () => {
  const a = preparar();
  await abrir(a);
  await a.falar();
  await a.conversa.interromperPor("interrompida");
  expect(a.devolvidos).toEqual(["vê o ficheiro"]);
  expect(a.desligar).toHaveBeenCalled();
  expect(a.conversa.retrato()).toMatchObject({ situacao: "interrompida", aOuvir: false });
  await a.passar(5_000, 0);
  expect(a.enviados).toEqual([]);
  expect(a.devolvidos).toHaveLength(1);
});

it("keeps a sentence still being written out for the box, never for the chat too", async () => {
  const escrito = Promise.withResolvers<string>();
  const a = preparar({ transcrever: () => escrito.promise });
  await abrir(a);
  await a.falar();
  await a.calar();
  const recolhido = a.conversa.fechar();
  escrito.resolve("apaga o rascunho");
  await recolhido;
  await a.passar(2_000, 0);
  expect(a.devolvidos).toEqual(["apaga o rascunho"]);
  expect(a.enviados).toEqual([]);
});

it("keeps the sound of a sentence that could not be written out", async () => {
  const a = preparar({ transcrever: () => Promise.reject(new Error("The connection dropped.")) });
  await abrir(a);
  await a.falar();
  await a.calar();
  await a.passar(8_000, 0);
  expect(a.audios).toHaveLength(1);
  expect(a.audios[0]!.byteLength).toBeGreaterThan(16_000);
  expect(a.enviados).toEqual([]);
});

it("writes a sentence out again only when the failure passes by itself", async () => {
  const vezes = async (erro: unknown) => {
    const transcrever = vi.fn(() => Promise.reject(erro));
    const ouvido = criarOuvido({
      transcrever,
      pago: () => false,
      repetivel: () => true,
      detetar: () => null,
    });
    const falhou = expect(ouvido.transcrever(1_000)).rejects.toBe(erro);
    await vi.advanceTimersByTimeAsync(8_000);
    await falhou;
    return transcrever.mock.calls.length;
  };
  // A refusal or a missing model fails the same way every time.
  expect(await vezes({ _tag: "EnvironmentScopeRequiredError" })).toBe(1);
  expect(
    await vezes({ _tag: "EnvironmentRequestInvalidError", reason: "speech_unavailable" }),
  ).toBe(1);
  expect(await vezes({ _tag: "EnvironmentRequestInvalidError", reason: "speech_busy" })).toBe(4);
  expect(await vezes({ _tag: "RemoteEnvironmentAuthTimeoutError" })).toBe(4);
  // Renewing the key of a DPoP connection over a dropped network, or with the key refused.
  const aoRenovar = (cause: unknown) =>
    new RemoteEnvironmentAuthFetchError({
      message: "Could not authorize the environment request.",
      cause,
    });
  const semRede = new ConnectionTransientError({ reason: "network", detail: "offline" });
  expect(await vezes(aoRenovar(semRede))).toBe(4);
  const recusada = new ConnectionBlockedError({ reason: "authentication", detail: "refused" });
  expect(await vezes(aoRenovar(recusada))).toBe(1);
});

it("does not hear itself where there is no echo cancellation, and a touch stops the reply", async () => {
  const a = preparar({ ecoCancelado: false });
  await abrir(a);
  a.chat.turno = "t1";
  a.chat.resposta = "Está um dia de sol.\n";
  a.conversa.mudou();
  await a.avancar(100);
  expect(a.conversa.retrato()).toMatchObject({ aResponder: true, aOuvir: false });
  await a.falar();
  await a.calar();
  expect(a.escrever).not.toHaveBeenCalled();
  a.conversa.interromper();
  await a.avancar(400);
  expect(a.conversa.retrato()).toMatchObject({ aResponder: false, aOuvir: true });
  await a.falar();
  await a.calar();
  expect(a.enviados).toEqual(["vê o ficheiro"]);
});

const pedido: PedidoPorVoz = {
  id: "p1",
  porVoz: true,
  quem: "Ana",
  acao: "publicar",
  detalhe: "npm publish",
};

it("takes a «yes» only after the request was heard to its end", async () => {
  const a = preparar({ ecoCancelado: false, transcrever: async () => "sim" });
  await abrir(a);
  a.chat.permissao = pedido;
  await a.avancar(200);
  expect(a.lidos).toEqual(["pede npm publish"]);
  // Hushed by a touch half way: the «yes» after it answers nothing.
  a.conversa.interromper();
  await a.avancar(400);
  await a.falar();
  await a.calar();
  expect(a.respostas).toEqual([]);
});

it("approves once with a «yes» said after the request was read", async () => {
  const a = preparar({ ecoCancelado: false, transcrever: async () => "sim" });
  await abrir(a);
  a.chat.permissao = pedido;
  await a.avancar(200);
  await a.acabarDeLer();
  await a.passar(400, 0);
  await a.falar();
  await a.calar();
  expect(a.respostas).toEqual(["once"]);
});

it("leaves the notice being read alone when an older reading ends late", async () => {
  const resposta = Promise.withResolvers<ReadAloudSettings>();
  const a = preparar({
    definicoes: (para) =>
      para === "resposta" ? resposta.promise : Promise.resolve(DEFAULT_CLIENT_SETTINGS.readAloud),
  });
  await abrir(a);
  a.chat.turno = "t1";
  a.chat.resposta = "Está um dia de sol.\n";
  a.conversa.mudou();
  a.conversa.interromper();
  a.chat.permissao = pedido;
  await a.avancar(200);
  resposta.resolve(DEFAULT_CLIENT_SETTINGS.readAloud);
  await a.avancar(200);
  expect(a.lidos).toEqual(["pede npm publish"]);
  expect(a.conversa.retrato()).toMatchObject({ aResponder: true });
});

/** A reply playing, and the person starting to talk over it. */
const falarPorCima = async (a: ReturnType<typeof preparar>) => {
  await abrir(a);
  a.chat.turno = "t1";
  a.chat.resposta = "Está um dia de sol.\n";
  a.conversa.mudou();
  await a.avancar(100);
  await a.passar(800, 0.3);
};

it("keeps words said over the reply when a call comes before they were judged", async () => {
  const a = preparar();
  await falarPorCima(a);
  await a.conversa.interromperPor("interrompida");
  expect(a.devolvidos).toEqual(["vê o ficheiro"]);
  expect(a.audios).toEqual([]);
});

it("keeps the sound at once when interrupted, before any try to write it out", async () => {
  const a = preparar({ transcrever: () => new Promise<string>(() => {}) });
  await abrir(a);
  await a.falar();
  void a.conversa.interromperPor("sem-computador");
  expect(a.audios).toHaveLength(1);
  expect(a.escrever).not.toHaveBeenCalled();
});

it("puts nothing in the box when the queue already has the words", async () => {
  const a = preparar({ tarde: true });
  await abrir(a);
  await a.falar();
  await a.conversa.interromperPor("fora-do-ecra");
  expect(a.devolvidos).toEqual([]);
  expect(a.audios).toHaveLength(1);
});

it("does not correct while paused, and puts what was being rewritten in the box", async () => {
  const a = preparar();
  await abrir(a);
  await a.falar();
  await a.calar();
  a.conversa.comecarCorrecao();
  a.conversa.rascunhar("vê a pasta");
  await a.conversa.interromperPor("fora-do-ecra");
  a.conversa.corrigir("vê a pasta");
  await a.avancar(200);
  expect(a.devolvidos).toEqual(["vê a pasta"]);
  expect(a.enviados).toEqual(["vê o ficheiro"]);
});

it("gives back only the rewrite of a sentence that had not left yet", async () => {
  const frases = [Promise.withResolvers<string>(), Promise.withResolvers<string>()];
  let vez = 0;
  const a = preparar({ transcrever: () => frases[vez++]!.promise });
  await abrir(a);
  await a.falar();
  await a.calar();
  await a.falar();
  // Written while the next one is being said: it waits for it, unsent.
  frases[0]!.resolve("vê o ficheiro");
  await a.avancar(100);
  await a.calar();
  expect(a.conversa.retrato()).toMatchObject({ podeCorrigir: true, situacao: "a-enviar" });
  a.conversa.comecarCorrecao();
  a.conversa.rascunhar("vê a pasta");
  const recolhido = a.conversa.interromperPor("fora-do-ecra");
  frases[1]!.resolve("e apaga o rascunho");
  await recolhido;
  expect(a.devolvidos).toEqual(["vê a pasta", "e apaga o rascunho"]);
  expect(a.enviados).toEqual([]);
});

it("does not ask again by itself for a microphone the person refused", async () => {
  const a = preparar({
    ligar: () => Promise.reject(new MicrofoneRecusado()),
  });
  await abrir(a);
  await a.passar(20_000, 0);
  expect(a.abrirMicrofone).toHaveBeenCalledTimes(1);
  expect(a.conversa.retrato()).toMatchObject({ situacao: "desistiu" });
  expect(a.largarSom).toHaveBeenCalled();
});

it("gives the sound back after the reply when the microphone was given up under it", async () => {
  const aberto = Promise.withResolvers<{ ecoCancelado: boolean }>();
  const a = preparar({ ligar: () => aberto.promise });
  await abrir(a);
  a.chat.turno = "t1";
  a.chat.resposta = "Está um dia de sol.\n";
  a.conversa.mudou();
  await a.avancar(100);
  expect(a.conversa.retrato()).toMatchObject({ aResponder: true });
  aberto.reject(new MicrofoneRecusado());
  await a.avancar(100);
  expect(a.largarSom).not.toHaveBeenCalled();
  await a.acabarDeLer();
  expect(a.largarSom).toHaveBeenCalledTimes(1);
});

it("keeps the sound between two sentences of a reply when the microphone was given up", async () => {
  const a = preparar({ ligar: () => Promise.reject(new MicrofoneRecusado()) });
  a.chat.aTrabalhar = true;
  await abrir(a);
  a.chat.turno = "t1";
  a.chat.resposta = "Está um dia de sol.\n";
  a.conversa.mudou();
  await a.avancar(100);
  await a.acabarDeLer();
  expect(a.largarSom).not.toHaveBeenCalled();
  a.chat.resposta += "Amanhã chove.\n";
  a.conversa.mudou();
  await a.avancar(100);
  await a.acabarDeLer();
  expect(a.lidos).toHaveLength(2);
  expect(a.largarSom).not.toHaveBeenCalled();
  // The agent ends with nothing left to read.
  a.chat.aTrabalhar = false;
  await a.avancar(200);
  expect(a.largarSom).toHaveBeenCalledTimes(1);
});

it("gives the sound back while paused, and opens the microphone again on resume", async () => {
  const a = preparar();
  await abrir(a);
  expect(a.largarSom).not.toHaveBeenCalled();
  await a.conversa.interromperPor("fora-do-ecra");
  expect(a.largarSom).toHaveBeenCalledTimes(1);
  a.conversa.retomar();
  await a.avancar(100);
  expect(a.abrirMicrofone).toHaveBeenCalledTimes(2);
});

it("starts one clock only, however many times it is told to start", async () => {
  const a = preparar();
  a.conversa.iniciar();
  a.conversa.iniciar();
  await a.avancar(100);
  await a.conversa.fechar();
  expect(vi.getTimerCount()).toBe(0);
});
