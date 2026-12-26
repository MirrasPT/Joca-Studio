import { CommandId, EnvironmentId, MessageId, ThreadId } from "@t3tools/contracts";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import {
  enviarPedido,
  largarPedidos,
  pedidosPorEnviar,
  recolherPedidos,
  type PedidoDeVoz,
} from "./filaDePedidos";

/** The words given back to the person, per chat. */
const caixas = new Map<string, string>();
const devolver = (saiu: PedidoDeVoz) => caixas.set(saiu.threadKey, saiu.texto);

const pedido = (id: string): PedidoDeVoz => ({
  threadKey: `chat-${id}`,
  environmentId: EnvironmentId.make("environment"),
  threadId: ThreadId.make("chat"),
  runtimeMode: "full-access",
  interactionMode: "default",
  texto: "vê o ficheiro",
  modo: "juntar",
  commandId: CommandId.make(`command-${id}`),
  messageId: MessageId.make(`message-${id}`),
  feitoEm: 0,
});

beforeEach(() => {
  vi.spyOn(Date, "now").mockReturnValue(1_000);
  const guardado = new Map<string, string>();
  vi.stubGlobal("window", {
    sessionStorage: {
      getItem: (chave: string) => guardado.get(chave) ?? null,
      setItem: (chave: string, valor: string) => guardado.set(chave, valor),
      removeItem: (chave: string) => guardado.delete(chave),
    },
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const jaEsperou = () => Promise.resolve();
const semLigacao = async () => {
  throw new Error("The connection dropped.");
};

it("keeps the same ids through a dropped connection and a reload, and never sends it twice", async () => {
  const um = pedido("um");
  const saidas: PedidoDeVoz[] = [];
  let ligado = false;
  const aceite = Promise.withResolvers<void>();
  const entregar = async (saiu: PedidoDeVoz) => {
    saidas.push(saiu);
    if (!ligado) await semLigacao();
    await aceite.promise;
  };

  const envio = enviarPedido(um, {
    entregar,
    devolver,
    esperar: async () => {
      ligado = true;
    },
  });
  // What a page that reloaded now would send again.
  expect(pedidosPorEnviar(um.threadKey)).toEqual([um]);
  await enviarPedido(um, { entregar, devolver, esperar: jaEsperou });
  aceite.resolve();
  await envio;

  expect(saidas.map((saiu) => saiu.commandId)).toEqual([um.commandId, um.commandId]);
  expect(pedidosPorEnviar(um.threadKey)).toEqual([]);
  expect(caixas.has(um.threadKey)).toBe(false);
});

it("is not sent later once the person said to stop", async () => {
  const dois = pedido("dois");
  let tentativas = 0;
  await enviarPedido(dois, {
    entregar: async () => {
      tentativas += 1;
      await semLigacao();
    },
    devolver,
    esperar: async () => largarPedidos(dois.threadKey),
  });

  expect(tentativas).toBe(1);
  expect(pedidosPorEnviar(dois.threadKey)).toEqual([]);
  expect(caixas.has(dois.threadKey)).toBe(false);
});

it("leaves the queue and gives the words back once the person is told it failed", async () => {
  const tres = pedido("tres");

  await expect(
    enviarPedido(tres, { entregar: semLigacao, devolver, esperar: jaEsperou }),
  ).rejects.toThrow("dropped");

  // Nothing left for a reload or a return to the chat to send.
  expect(pedidosPorEnviar(tres.threadKey)).toEqual([]);
  expect(caixas.get(tres.threadKey)).toBe("vê o ficheiro");
});

it("gives back what has not left when the conversation is closed", async () => {
  const quatro = pedido("quatro");
  let tentativas = 0;
  const falhar = async () => {
    tentativas += 1;
    await semLigacao();
  };
  // Closed between two tries: it is not tried again.
  await enviarPedido(quatro, {
    entregar: falhar,
    devolver,
    esperar: async () => recolherPedidos(quatro.threadKey, devolver),
  });

  expect(tentativas).toBe(1);
  expect(pedidosPorEnviar(quatro.threadKey)).toEqual([]);
  expect(caixas.get(quatro.threadKey)).toBe("vê o ficheiro");

  // Closed while the server may be taking it: that try is the last.
  const cinco = pedido("cinco");
  const envio = enviarPedido(cinco, {
    entregar: async () => {
      recolherPedidos(cinco.threadKey, devolver);
      await falhar();
    },
    devolver,
    esperar: jaEsperou,
  });

  await expect(envio).rejects.toThrow("dropped");
  expect(tentativas).toBe(2);
  expect(caixas.get(cinco.threadKey)).toBe("vê o ficheiro");
});
