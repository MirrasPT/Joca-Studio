import { CommandId, EnvironmentId, MessageId, ThreadId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";

import { criarFilaDePedidos, type PedidoDeVoz } from "./filaDePedidos.ts";

const pedido = (id: string, feitoEm: number): PedidoDeVoz => ({
  threadKey: "casa:chat",
  environmentId: EnvironmentId.make("casa"),
  threadId: ThreadId.make("chat"),
  runtimeMode: "approval-required",
  interactionMode: "default",
  texto: id,
  modo: "juntar",
  commandId: CommandId.make(id),
  messageId: MessageId.make(id),
  feitoEm,
});

it("after a restart, sends the recent request again and gives back the old one", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(10 * 60_000);
  let guardado: string | null = JSON.stringify([
    pedido("de ontem", 0),
    pedido("de agora", 10 * 60_000),
  ]);
  const fila = criarFilaDePedidos({
    ler: () => guardado,
    gravar: (valor) => {
      guardado = valor;
    },
  });
  const enviados: string[] = [];
  const devolvidos: string[] = [];
  fila.retomar(
    {
      entregar: async ({ commandId }) => void enviados.push(commandId),
      devolver: ({ texto }) => devolvidos.push(texto),
    },
    () => {},
  );
  await vi.runAllTimersAsync();
  expect(enviados).toEqual(["de agora"]);
  expect(devolvidos).toEqual(["de ontem"]);
  expect(guardado).toBe(null);
  vi.useRealTimers();
});
