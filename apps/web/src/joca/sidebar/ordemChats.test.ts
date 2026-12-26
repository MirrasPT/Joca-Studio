import { jocaPlanoNaPasta } from "@t3tools/client-runtime/state/joca-pastas";
import { describe, expect, it, vi } from "vite-plus/test";

import { dropJocaThread, jocaGravarOrdem, type JocaArrastoDeChats } from "./ordemChats";

const chat = (id: string, createdAt: string, activeOrderKey: string | null = null) => ({
  environmentId: "pc",
  id,
  createdAt,
  activeOrderKey,
});

// Newest first, as the manual order shows chats with no stored key.
const app = [
  chat("c", "2026-11-03T09:00:00.000Z"),
  chat("b", "2026-11-02T09:00:00.000Z"),
  chat("a", "2026-11-01T09:00:00.000Z"),
];
const site = [chat("s", "2026-11-04T09:00:00.000Z")];
const todos = new Set([...app, ...site].map((item) => `pc:${item.id}`));
const arrasto: JocaArrastoDeChats = { pastas: [app, site], gravaveis: todos };

/** A drag from `de` to `para`; rows 40 px apart in the order shown. */
const largar = (de: string, para: string | null, ordem: readonly string[] = ["c", "b", "a"]) => ({
  active: { id: `pc:${de}`, rect: { current: { initial: { top: ordem.indexOf(de) * 40 } } } },
  over:
    para === null
      ? null
      : { id: `pc:${para}`, rect: { top: Math.max(0, ordem.indexOf(para)) * 40 } },
});

function soltar(
  de: string,
  para: string | null,
  contexto: JocaArrastoDeChats | null = arrasto,
  ordem?: readonly string[],
) {
  const gravar = vi.fn();
  const tratado = dropJocaThread(largar(de, para, ordem) as never, contexto, gravar);
  return { tratado, gravar };
}

describe("dropJocaThread", () => {
  it("dropped on another chat of the same folder, writes jocaPlanoNaPasta's plan", () => {
    const { tratado, gravar } = soltar("c", "a");
    expect(tratado).toBe(true);
    expect(gravar).toHaveBeenCalledWith(
      jocaPlanoNaPasta({
        ordenados: app,
        movido: "pc:c",
        destino: { alvo: "pc:a", lado: "after" },
        gravaveis: todos,
      }),
    );
    // The first move in a folder with no keys gives every chat one, in the new order.
    const plano = gravar.mock.calls[0]![0] as ReadonlyArray<{ chave: string; orderKey: string }>;
    expect(
      plano
        .toSorted((left, right) => left.orderKey.localeCompare(right.orderKey))
        .map((p) => p.chave),
    ).toEqual(["pc:b", "pc:a", "pc:c"]);
  });

  it("dropping upwards lands before the target", () => {
    const { gravar } = soltar("a", "c");
    const plano = gravar.mock.calls[0]![0] as ReadonlyArray<{ chave: string; orderKey: string }>;
    expect(
      plano
        .toSorted((left, right) => left.orderKey.localeCompare(right.orderKey))
        .map((p) => p.chave),
    ).toEqual(["pc:a", "pc:c", "pc:b"]);
  });

  it("writes nothing on another folder's chat, on its own place, or off the list", () => {
    for (const [de, para] of [
      ["c", "s"],
      ["c", "c"],
      ["c", null],
    ] as const) {
      const { tratado, gravar } = soltar(de, para, arrasto, ["c", "b", "a", "s"]);
      expect(tratado).toBe(true);
      expect(gravar).not.toHaveBeenCalled();
    }
  });

  it("leaves a bot chat's drag to the T3 (bot chats are not in the folder lists)", () => {
    const { tratado, gravar } = soltar("bot", "a", arrasto, ["c", "b", "a", "bot"]);
    expect(tratado).toBe(false);
    expect(gravar).not.toHaveBeenCalled();
  });

  it("does nothing outside Manual (no drag context)", () => {
    const { tratado, gravar } = soltar("c", "a", null);
    expect(tratado).toBe(false);
    expect(gravar).not.toHaveBeenCalled();
  });

  it("refuses when a chat that must be written sits on a machine that is off", () => {
    const { tratado, gravar } = soltar("c", "a", {
      pastas: [app],
      gravaveis: new Set(["pc:c", "pc:b"]),
    });
    expect(tratado).toBe(true);
    expect(gravar).toHaveBeenCalledWith(null);
  });
});

describe("jocaGravarOrdem", () => {
  it("writes each chat in turn and stops at the first failure", async () => {
    const reorder = vi.fn((chave: string) =>
      Promise.resolve({ _tag: chave === "pc:b" ? "Failure" : "Success" }),
    );
    expect(
      await jocaGravarOrdem(
        [
          { chave: "pc:a", orderKey: "a0" },
          { chave: "pc:b", orderKey: "a1" },
          { chave: "pc:c", orderKey: "a2" },
        ],
        reorder,
      ),
    ).toBe(false);
    expect(reorder.mock.calls.map(([chave]) => chave)).toEqual(["pc:a", "pc:b"]);
  });

  it("a refused plan writes nothing", async () => {
    const reorder = vi.fn(() => Promise.resolve({ _tag: "Success" }));
    expect(await jocaGravarOrdem(null, reorder)).toBe(false);
    expect(reorder).not.toHaveBeenCalled();
  });
});
