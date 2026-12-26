import type { EnvironmentId, OrchestrationV2ShellSnapshot } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import { Atom, AtomRegistry } from "effect/reactivity";
import { describe, expect, it } from "vite-plus/test";

import {
  aplicarPedidosDeArquivo,
  criarArquivoPendente,
  lerPedidosGravados,
  type PedidoDeArquivo,
  sincronizarArquivoPendente,
} from "./jocaArquivoPendente.ts";
import { EMPTY_SHELL_STATE, type EnvironmentShellState } from "./shell.ts";

const WINDOWS = "windows" as EnvironmentId;
const EM = "2026-11-25T13:00:00.000Z";

const pedido = (
  tipo: PedidoDeArquivo["tipo"],
  id: string,
  arquivado = true,
  environmentId: string = WINDOWS,
): PedidoDeArquivo => ({ tipo, environmentId, id, arquivado, em: EM });

const estado = (): EnvironmentShellState => ({
  ...EMPTY_SHELL_STATE,
  snapshot: Option.some({
    projects: [
      { id: "site", title: "Site", archivedAt: null },
      { id: "outro", title: "Outro", archivedAt: null },
    ],
    threads: [
      { id: "chat-1", projectId: "site", archivedAt: null },
      { id: "chat-2", projectId: "outro", archivedAt: null },
    ],
  } as unknown as OrchestrationV2ShellSnapshot),
});

describe("aplicarPedidosDeArquivo", () => {
  it("mostra arquivados o projeto e os chats pedidos, sem tocar nos outros", () => {
    const antes = estado();
    const depois = aplicarPedidosDeArquivo(antes, [
      pedido("projeto", "site"),
      pedido("chat", "chat-1"),
    ]);
    const snapshot = Option.getOrThrow(depois.snapshot);
    const original = Option.getOrThrow(antes.snapshot);
    expect(snapshot.projects[0]?.archivedAt).toBe(EM);
    expect(snapshot.projects[1]).toBe(original.projects[1]);
    expect(snapshot.threads[0]?.archivedAt).toEqual(DateTime.makeUnsafe(EM));
    expect(snapshot.threads[1]).toBe(original.threads[1]);
  });

  it("desarquivar pendente traz o projeto de volta e, sem pedidos, devolve o mesmo estado", () => {
    const arquivado = aplicarPedidosDeArquivo(estado(), [pedido("projeto", "site")]);
    const devolvido = aplicarPedidosDeArquivo(arquivado, [pedido("projeto", "site", false)]);
    expect(Option.getOrThrow(devolvido.snapshot).projects[0]?.archivedAt).toBeNull();
    expect(aplicarPedidosDeArquivo(arquivado, [])).toBe(arquivado);
  });
});

describe("lerPedidosGravados", () => {
  it("ignora texto em falta ou estragado", () => {
    expect(lerPedidosGravados(null)).toEqual([]);
    expect(lerPedidosGravados("{não é json")).toEqual([]);
    expect(lerPedidosGravados(JSON.stringify([pedido("chat", "c")]))).toEqual([
      pedido("chat", "c"),
    ]);
  });
});

describe("sincronizarArquivoPendente", () => {
  const montar = (aplicar: (pedido: PedidoDeArquivo) => Promise<boolean>) => {
    const registry = AtomRegistry.make();
    const gravados: Array<ReadonlyArray<PedidoDeArquivo>> = [];
    const arquivo = criarArquivoPendente({ ler: () => [], gravar: (p) => gravados.push(p) });
    const ligada = Atom.make(false).pipe(Atom.keepAlive);
    const recusados: PedidoDeArquivo[] = [];
    let terminou: () => void = () => {};
    const terminado = () => new Promise<void>((resolve) => (terminou = resolve));
    const parar = sincronizarArquivoPendente({
      registry,
      arquivo,
      ligadaAtom: () => ligada,
      aplicar,
      aoTerminar: () => terminou(),
      aoRecusar: (p) => {
        recusados.push(p);
        terminou();
      },
    });
    return { registry, arquivo, ligada, gravados, recusados, terminado, parar };
  };

  it("espera pela máquina e aplica o projeto antes dos chats", async () => {
    const aplicados: string[] = [];
    const t = montar(async (p) => {
      aplicados.push(p.id);
      return true;
    });
    t.arquivo.juntar(t.registry, [pedido("chat", "chat-1"), pedido("projeto", "site")]);
    expect(aplicados).toEqual([]);

    const fim = t.terminado();
    t.registry.set(t.ligada, true);
    await fim;
    expect(aplicados).toEqual(["site", "chat-1"]);
    expect(t.registry.get(t.arquivo.pedidosAtom)).toEqual([]);
    expect(t.gravados.at(-1)).toEqual([]);
    t.parar();
  });

  it("um pedido recusado com a máquina ligada sai da fila e é avisado", async () => {
    const t = montar(async () => false);
    t.registry.set(t.ligada, true);
    const fim = t.terminado();
    t.arquivo.juntar(t.registry, [pedido("projeto", "apagado")]);
    await fim;
    expect(t.recusados.map((p) => p.id)).toEqual(["apagado"]);
    expect(t.registry.get(t.arquivo.pedidosAtom)).toEqual([]);
    t.parar();
  });

  it("um pedido novo para o mesmo projeto substitui o anterior", () => {
    const t = montar(async () => true);
    t.arquivo.juntar(t.registry, [pedido("projeto", "site")]);
    t.arquivo.juntar(t.registry, [pedido("projeto", "site", false)]);
    expect(t.registry.get(t.arquivo.pedidosAtom)).toEqual([pedido("projeto", "site", false)]);
    t.parar();
  });
});
