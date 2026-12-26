import * as HostProcess from "@t3tools/shared/HostProcess";
import { describe, expect, it } from "vite-plus/test";

import {
  criarLeituraAPedido,
  criarOlhar,
  porEcra,
  vigiarEcras,
  type EcrasQueAvisam,
  type JanelaNoEcra,
  type SistemaDoOlhar,
} from "./partilha.ts";
import { arrancarNoMac } from "./partilhaMac.ts";

const ECRA = { x: 0, y: 0, width: 1000, height: 500 };
const COFRE: JanelaNoEcra = {
  numero: 1,
  dono: "1Password",
  titulo: "Início",
  bounds: { x: 800, y: 400, width: 400, height: 200 },
};
const EDITOR: JanelaNoEcra = { numero: 2, dono: "Code", titulo: "notas.md", bounds: ECRA };

const sistema = (mudancas: Partial<SistemaDoOlhar> = {}): SistemaDoOlhar => ({
  platform: "win32",
  janelas: async () => [EDITOR, COFRE],
  nomeDaFonte: async () => "Editor",
  ponteiro: () => ({ x: 500, y: 250 }),
  ...mudancas,
});

describe("what is blacked out of a shared screen", () => {
  it("covers the password manager's window, as far as it is on the picture", async () => {
    expect(await criarOlhar(sistema())("screen:0:0", ECRA)).toEqual({
      tapar: [{ x: 0.8, y: 0.8, width: 0.2, height: 0.2 }],
      ponteiro: { x: 0.5, y: 0.5 },
      proibido: false,
    });
  });

  it("sends nothing of a window that is a password manager, by its title or its program", async () => {
    const olhar = criarOlhar(sistema());
    expect((await olhar("window:1:0", null)).proibido).toBe(true);
    expect((await olhar("window:2:0", null)).proibido).toBe(false);
    const cofreNoSite = { ...EDITOR, dono: "chrome", titulo: "Bitwarden Web Vault" };
    const site = criarOlhar(sistema({ janelas: async () => [cofreNoSite] }));
    expect((await site("window:2:0", null)).proibido).toBe(true);
  });

  it("sends nothing when the system cannot say what is where", async () => {
    for (const cego of [
      sistema({ janelas: async () => null }),
      sistema({ janelas: () => Promise.reject(new Error("no")) }),
      sistema({ janelas: async () => [{ ...COFRE, bounds: null }] }),
    ]) {
      expect((await criarOlhar(cego)("screen:0:0", ECRA)).proibido).toBe(true);
    }
    // Linux shares windows by their titles alone, and never a screen.
    const linux = criarOlhar(sistema({ platform: "linux", janelas: async () => null }));
    expect((await linux("screen:0:0", ECRA)).proibido).toBe(true);
    expect((await linux("window:9:0", null)).proibido).toBe(false);
  });
});

it("cuts a window across two screens by screen, each at its own scale", async () => {
  // The second screen, to the right, is at 200%.
  const ecras = [
    {
      pixeis: { x: 0, y: 0, width: 1920, height: 1080 },
      dip: { x: 0, y: 0, width: 1920, height: 1080 },
    },
    {
      pixeis: { x: 1920, y: 0, width: 3840, height: 2160 },
      dip: { x: 1920, y: 0, width: 1920, height: 1080 },
    },
  ];
  const partes = porEcra({ x: 1520, y: 100, width: 900, height: 500 }, ecras);
  expect(partes).toEqual([
    { x: 1520, y: 100, width: 400, height: 500 },
    { x: 1920, y: 50, width: 250, height: 250 },
  ]);
  // `bounds` is what one scale for the whole makes of it: 200 pixels of the first screen are left out.
  const cofre = { ...COFRE, bounds: { x: 1720, y: 50, width: 450, height: 250 }, partes };
  const olhar = criarOlhar(sistema({ janelas: async () => [cofre] }));
  expect((await olhar("screen:0:0", ecras[0]!.dip)).tapar).toEqual([
    { x: 1520 / 1920, y: 100 / 1080, width: 400 / 1920, height: 500 / 1080 },
  ]);
});

it("takes only the windows read for this call, never a reading from before it", async () => {
  let ouvir: (linha: string) => void = () => {};
  const perguntas: number[] = [];
  const leitura = criarLeituraAPedido((aoOuvir) => {
    ouvir = aoOuvir;
    return { perguntar: (numero) => void perguntas.push(numero), fechar: () => {} };
  }, 20);
  const linha = (numero: number, dono: string) =>
    JSON.stringify([numero, [[7, dono, "", 0, 0, 10, 10]]]);
  leitura.comecar();
  const primeira = leitura.ler();
  ouvir(linha(1, "Code"));
  expect((await primeira)?.map((janela) => janela.dono)).toEqual(["Code"]);

  const segunda = leitura.ler();
  expect(perguntas).toEqual([1, 2]);
  // The answer to the first, again: it is not the screen as it is now.
  ouvir(linha(1, "Code"));
  ouvir(linha(2, "1Password"));
  expect((await segunda)?.map((janela) => janela.dono)).toEqual(["1Password"]);

  // No answer in time, or an empty one, is not knowing.
  expect(await leitura.ler()).toBeNull();
  const vazia = leitura.ler();
  ouvir(JSON.stringify([4, []]));
  expect(await vazia).toBeNull();
  expect(() => ouvir("[5,null]")).not.toThrow();
});

it.runIf(HostProcess.Platform.defaultValue() === "darwin")(
  "macOS answers each question with its number",
  async () => {
    let responder: (linha: string) => void = () => {};
    const resposta = new Promise<string>((resolver) => {
      responder = resolver;
    });
    const processo = arrancarNoMac(
      (linha) => responder(linha),
      () => responder("lost"),
    );
    processo.perguntar(7);
    const [numero, janelas] = JSON.parse(await resposta) as [number, unknown[]];
    processo.fechar();
    expect(numero).toBe(7);
    expect(Array.isArray(janelas)).toBe(true);
  },
);

it("says when the screens change under what is shared, and not for a work area alone", () => {
  const ouvintes = new Map<string, (...args: Array<unknown>) => void>();
  const ecras: EcrasQueAvisam = {
    on: (evento, ouvinte) => ouvintes.set(evento, ouvinte),
    off: (evento) => ouvintes.delete(evento),
  };
  let vezes = 0;
  const largar = vigiarEcras(ecras, () => (vezes += 1));
  ouvintes.get("display-metrics-changed")!({}, {}, ["workArea"]);
  expect(vezes).toBe(0);
  ouvintes.get("display-metrics-changed")!({}, {}, ["workArea", "scaleFactor"]);
  ouvintes.get("display-added")!({}, {});
  ouvintes.get("display-removed")!({}, {});
  expect(vezes).toBe(3);
  largar();
  expect(ouvintes.size).toBe(0);
});
