import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import {
  ATRAVESSAR_INICIAL,
  AlvoNaPrincipal,
  opcoesDaJanela,
  pedidoDeRato,
  PedidoDeMenu,
  podeAtravessar,
} from "./flutuante.ts";

const decodeAlvo = Schema.decodeUnknownOption(AlvoNaPrincipal);
const decodeMenu = Schema.decodeUnknownOption(PedidoDeMenu);
const aceitaAlvo = (valor: unknown) => Option.isSome(decodeAlvo(valor));
const aceitaMenu = (valor: unknown) => Option.isSome(decodeMenu(valor));

describe("janela do JOCA: transparente e clique-através", () => {
  it("is transparent and frameless, without the system shadow", () => {
    const windows = opcoesDaJanela("win32");
    expect(windows).toMatchObject({
      transparent: true,
      frame: false,
      hasShadow: false,
      thickFrame: false,
      backgroundColor: "#00000000",
      resizable: false,
      alwaysOnTop: true,
      skipTaskbar: true,
    });
    expect(windows).not.toHaveProperty("type");

    const mac = opcoesDaJanela("darwin");
    expect(mac).toMatchObject({ transparent: true, frame: false, type: "panel" });
    expect(mac).not.toHaveProperty("thickFrame");

    const linux = opcoesDaJanela("linux");
    expect(linux).toMatchObject({ transparent: true, frame: false, hasShadow: false });
    expect(linux).not.toHaveProperty("thickFrame");
    expect(linux).not.toHaveProperty("type");
  });

  it("lets the mouse through only where the system can forward it back", () => {
    expect(podeAtravessar("win32")).toBe(true);
    expect(podeAtravessar("darwin")).toBe(true);
    expect(podeAtravessar("linux")).toBe(false);
    expect(ATRAVESSAR_INICIAL).toBe(true);

    expect(pedidoDeRato(true, "win32")).toEqual({ ignore: true, forward: true });
    expect(pedidoDeRato(false, "darwin")).toEqual({ ignore: false, forward: false });
    expect(pedidoDeRato(true, "linux")).toEqual({ ignore: false, forward: false });
    expect(pedidoDeRato(false, "linux")).toEqual({ ignore: false, forward: false });
  });

  it("accepts the four targets in the main window and refuses bad ids", () => {
    expect(aceitaAlvo({ tipo: "chat" })).toBe(true);
    expect(aceitaAlvo({ tipo: "avisos", aba: "atividade" })).toBe(true);
    expect(aceitaAlvo({ tipo: "memoria" })).toBe(true);
    expect(aceitaAlvo({ tipo: "fio", environmentId: null, threadId: "t1" })).toBe(true);
    expect(aceitaAlvo({ tipo: "fio", environmentId: "e1", threadId: "t1" })).toBe(true);

    expect(aceitaAlvo({ tipo: "fio", environmentId: null, threadId: "" })).toBe(false);
    expect(aceitaAlvo({ tipo: "fio", environmentId: null, threadId: "t".repeat(201) })).toBe(false);
    expect(aceitaAlvo({ tipo: "fio", environmentId: "", threadId: "t1" })).toBe(false);
    expect(aceitaAlvo({ tipo: "avisos", aba: "outra" })).toBe(false);
    expect(aceitaAlvo({ tipo: "definicoes" })).toBe(false);
  });

  it("accepts a menu of known items and refuses anything else", () => {
    const item = { id: "memoria", label: "JOCA's memory", enabled: true };
    expect(aceitaMenu({ items: [item] })).toBe(true);
    expect(aceitaMenu({ items: [] })).toBe(true);
    expect(aceitaMenu({ items: Array.from({ length: 6 }, () => item) })).toBe(true);
    expect(aceitaMenu({ items: [{ ...item, label: "x".repeat(80) }] })).toBe(true);

    expect(aceitaMenu({ items: [{ ...item, id: "sair" }] })).toBe(false);
    expect(aceitaMenu({ items: [{ ...item, label: "" }] })).toBe(false);
    expect(aceitaMenu({ items: [{ ...item, label: "x".repeat(81) }] })).toBe(false);
    expect(aceitaMenu({ items: Array.from({ length: 7 }, () => item) })).toBe(false);
  });
});
