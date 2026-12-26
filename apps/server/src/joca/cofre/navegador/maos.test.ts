// JOCA: COFRE-SRV
import { ThreadId } from "@t3tools/contracts";
import { afterEach, describe, expect, it } from "vite-plus/test";

import type { PreparacaoDoCheckout } from "../tipos.ts";
import { documentoNovo, guardaDoCofre, limparGuarda, marcarScript, seguirAba } from "./guarda.ts";
import { paginaEm } from "./testkit.ts";
import { type AbaDoCofre, fazerMaos } from "./maos.ts";
import { haSegredos, limparSegredos } from "./redigir.ts";

const THREAD = ThreadId.make("thread-1");
const TAB = "tab-1";
const CHAVE = `${THREAD}\u0000${TAB}`;
const CARTAO = {
  number: "4242424242424242",
  cvc: "987",
  holder: "MARIA TESTE QUALQUER",
  expMonth: 8,
  expYear: 2029,
};
const FIELDS = {
  number: "#numero",
  expiry: { ref: "#validade", format: "MM/YY" as const },
  cvc: "#cvc",
  holder: "#titular",
};

afterEach(() => {
  limparGuarda();
  limparSegredos();
});

interface Estado {
  loader: string;
  pageUrl: string;
  gravando: boolean;
  ativo: () => boolean;
  falharEm?: string;
  escritas: Array<readonly [string, string]>;
  segredosAntes: Array<boolean>;
  cliques: number;
  limpezas: Array<ReadonlyArray<string>>;
  trabalhadorNovo: boolean;
  durante?: () => Promise<void>;
}

const elemento = (
  seletor: string,
  tag = "INPUT",
  opcoes?: Array<{ value: string; label: string }>,
) => ({
  tagName: tag,
  maxLength: -1,
  isConnected: true,
  textContent: seletor === "#pagar" ? " Pagar  12,50 € " : "",
  getAttribute: () => null,
  ...(opcoes ? { options: opcoes } : {}),
});

const montar = (
  origens: Record<string, string> = {},
  tipos: Record<string, ReturnType<typeof elemento>> = {},
) => {
  let agora = 1_000_000;
  const estado: Estado = {
    loader: "loader-1",
    pageUrl: "https://loja.test/checkout",
    gravando: false,
    ativo: () => true,
    escritas: [],
    segredosAntes: [],
    cliques: 0,
    limpezas: [],
    trabalhadorNovo: false,
  };
  const alca = (seletor: string) => ({
    ownerFrame: async () => ({ url: () => origens[seletor] ?? "https://loja.test/checkout" }),
    evaluate: async <R>(fn: (node: unknown) => R) => fn(tipos[seletor] ?? elemento(seletor)),
    fill: async (valor: string) => {
      estado.segredosAntes.push(haSegredos(agora));
      if (estado.falharEm === seletor && valor !== "") throw new Error(`fill ${valor} failed`);
      await estado.durante?.();
      estado.escritas.push([seletor, valor]);
    },
    selectOption: async (valor: string) => {
      estado.escritas.push([seletor, valor]);
      return [valor];
    },
    isEnabled: async () => estado.ativo(),
    click: async () => {
      estado.cliques += 1;
    },
    dispose: async () => {},
  });
  const page = {
    url: () => estado.pageUrl,
    locator: (seletor: string) => ({ elementHandle: async () => alca(seletor) }),
  };
  const cdp = { send: async () => ({ frameTree: { frame: { loaderId: estado.loader } } }) };
  const maos = fazerMaos({
    aba: (threadId, tabId) =>
      threadId === THREAD && tabId === TAB
        ? ({
            chave: CHAVE,
            page,
            cdp,
            gravando: () => estado.gravando,
            limpar: async (sites: ReadonlyArray<string>) => {
              estado.limpezas.push(sites);
              estado.loader = `limpo-${estado.limpezas.length}`;
              documentoNovo(CHAVE, estado.loader);
            },
            trabalhadorNovo: async () => estado.trabalhadorNovo,
            sistema: (run: () => Promise<unknown>) => run(),
          } as unknown as AbaDoCofre)
        : undefined,
    agora: () => agora,
    esperar: async (ms) => {
      agora += ms;
    },
  });
  return { estado, maos };
};

const preparar = async (maos: ReturnType<typeof montar>["maos"], fields = FIELDS) => {
  const preparacao = await maos.preparar({
    threadId: THREAD,
    tabId: TAB,
    fields,
    submit: "#pagar",
  });
  if ("erro" in preparacao) throw new Error(preparacao.erro);
  return preparacao as PreparacaoDoCheckout;
};

const entrar = (maos: ReturnType<typeof montar>["maos"], preparacao: PreparacaoDoCheckout) =>
  maos.entrar({ threadId: THREAD, tabId: TAB, preparacao, cartao: CARTAO });

describe("preparar", () => {
  it("lê o documento, as origens de cada campo e o nome do botão", async () => {
    const { maos } = montar({ "#numero": "https://js.stripe.test/frame" });
    expect(await preparar(maos)).toEqual({
      pageOrigin: "https://loja.test",
      documento: "loader-1",
      campos: {
        number: { selector: "#numero", origin: "https://js.stripe.test" },
        expiry: { selector: "#validade", origin: "https://loja.test", format: "MM/YY" },
        cvc: { selector: "#cvc", origin: "https://loja.test" },
        holder: { selector: "#titular", origin: "https://loja.test" },
      },
      submit: { selector: "#pagar", origin: "https://loja.test", nome: "Pagar 12,50 €" },
    });
  });

  it("recusa campos fora de https e abas a gravar", async () => {
    const { maos, estado } = montar({ "#cvc": "http://outra.test/frame" });
    expect(
      await maos.preparar({ threadId: THREAD, tabId: TAB, fields: FIELDS, submit: "#pagar" }),
    ).toEqual({ erro: "A card field is not on an https page." });
    estado.gravando = true;
    expect(
      await maos.preparar({ threadId: THREAD, tabId: TAB, fields: FIELDS, submit: "#pagar" }),
    ).toEqual({ erro: "Stop the recording on this tab before paying." });
  });
});

describe("entrar", () => {
  it("regista os segredos antes de escrever, escreve pela ordem e carrega no botão", async () => {
    const { maos, estado } = montar();
    const preparacao = await preparar(maos);
    expect(await entrar(maos, preparacao)).toEqual({ _tag: "Submetido" });
    expect(estado.segredosAntes[0]).toBe(true);
    expect(estado.escritas).toEqual([
      ["#numero", "4242424242424242"],
      ["#validade", "08/29"],
      ["#cvc", "987"],
      ["#titular", "MARIA TESTE QUALQUER"],
    ]);
    expect(estado.cliques).toBe(1);
    // A aba abre no fim, mas o documento do cartão fica sem scripts nem imagens.
    await expect(guardaDoCofre({ chave: CHAVE, operation: "click" })).resolves.toBeUndefined();
    await expect(
      guardaDoCofre({
        chave: CHAVE,
        operation: "evaluate",
        documentoAtual: async () => "loader-1",
      }),
    ).rejects.toMatchObject({ message: expect.stringContaining("stay off on this site") });
    await expect(
      guardaDoCofre({
        chave: CHAVE,
        operation: "snapshot",
        documentoAtual: async () => "loader-1",
      }),
    ).resolves.toEqual({ pixelsRequired: false });
    await expect(
      guardaDoCofre({
        chave: CHAVE,
        operation: "evaluate",
        documentoAtual: async () => "loader-2",
      }),
    ).resolves.toBeUndefined();
  });

  it("durante a entrada a aba recusa tudo menos status", async () => {
    const { maos, estado } = montar();
    const preparacao = await preparar(maos);
    const vistos: Array<[string, boolean]> = [];
    estado.durante = async () => {
      if (vistos.length > 0) return;
      for (const operation of [
        "snapshot",
        "evaluate",
        "click",
        "type",
        "recordingStart",
        "navigate",
        "status",
      ] as const) {
        const recusou = await guardaDoCofre({ chave: CHAVE, operation }).then(
          () => false,
          () => true,
        );
        vistos.push([operation, recusou]);
      }
    };
    expect(await entrar(maos, preparacao)).toEqual({ _tag: "Submetido" });
    expect(vistos).toEqual([
      ["snapshot", true],
      ["evaluate", true],
      ["click", true],
      ["type", true],
      ["recordingStart", true],
      ["navigate", true],
      ["status", false],
    ]);
  });

  it("uma segunda entrada na mesma aba enquanto a primeira corre é recusada", async () => {
    const { maos, estado } = montar();
    const preparacao = await preparar(maos);
    let segunda: Promise<unknown> | undefined;
    estado.durante = async () => {
      segunda ??= entrar(maos, preparacao);
    };
    expect(await entrar(maos, preparacao)).toEqual({ _tag: "Submetido" });
    expect(await segunda).toEqual({
      _tag: "NaoEntrou",
      motivo: "já há um cartão a ser escrito nesta aba",
    });
  });

  it("documento mudado desde o pedido → NaoEntrou sem escrever nada", async () => {
    const { maos, estado } = montar();
    const preparacao = await preparar(maos);
    estado.loader = "loader-2";
    expect(await entrar(maos, preparacao)).toMatchObject({ _tag: "NaoEntrou" });
    expect(estado.escritas).toEqual([]);
    expect(estado.cliques).toBe(0);
  });

  it("origem de um campo mudada → NaoEntrou sem escrever nada", async () => {
    const origens: Record<string, string> = {};
    const { maos, estado } = montar(origens);
    const preparacao = await preparar(maos);
    origens["#cvc"] = "https://evil.test/";
    expect(await entrar(maos, preparacao)).toMatchObject({ _tag: "NaoEntrou" });
    expect(estado.escritas).toEqual([]);
  });

  it("botão inativo durante 30 s → NaoEntrou, sem forçar, e os campos limpos", async () => {
    const { maos, estado } = montar();
    estado.ativo = () => false;
    const preparacao = await preparar(maos);
    expect(await entrar(maos, preparacao)).toEqual({
      _tag: "NaoEntrou",
      motivo: "o botão de pagar ficou inativo durante 30 s; os campos do cartão foram limpos",
    });
    expect(estado.cliques).toBe(0);
    expect(estado.escritas.slice(-4)).toEqual([
      ["#numero", ""],
      ["#validade", ""],
      ["#cvc", ""],
      ["#titular", ""],
    ]);
  });

  it("falha a meio da escrita → Incerto, a aba abre e o documento fica selado", async () => {
    const { maos, estado } = montar();
    estado.falharEm = "#cvc";
    const preparacao = await preparar(maos);
    const resultado = await entrar(maos, preparacao);
    expect(resultado).toEqual({ _tag: "Incerto", motivo: "a escrita do cartão parou a meio" });
    // O motivo nunca leva o que estava a ser escrito.
    expect(JSON.stringify(resultado)).not.toContain("987");
    await expect(guardaDoCofre({ chave: CHAVE, operation: "click" })).resolves.toBeUndefined();
    await expect(
      guardaDoCofre({
        chave: CHAVE,
        operation: "evaluate",
        documentoAtual: async () => "loader-1",
      }),
    ).rejects.toBeDefined();
  });

  it("aba a gravar → NaoEntrou e nada é escrito", async () => {
    const { maos, estado } = montar();
    const preparacao = await preparar(maos);
    estado.gravando = true;
    expect(await entrar(maos, preparacao)).toEqual({
      _tag: "NaoEntrou",
      motivo: "a aba está a gravar; nada foi escrito",
    });
    expect(estado.escritas).toEqual([]);
  });

  it("<select> de mês e ano escolhem a opção que existe", async () => {
    const meses = [{ value: "08", label: "08 - agosto" }];
    const anos = [{ value: "29", label: "2029" }];
    const { maos, estado } = montar(
      {},
      { "#mes": elemento("#mes", "SELECT", meses), "#ano": elemento("#ano", "SELECT", anos) },
    );
    const preparacao = await preparar(maos, {
      number: "#numero",
      expiryMonth: "#mes",
      expiryYear: "#ano",
      cvc: "#cvc",
    } as unknown as typeof FIELDS);
    expect(await entrar(maos, preparacao)).toEqual({ _tag: "Submetido" });
    expect(estado.escritas).toEqual([
      ["#numero", "4242424242424242"],
      ["#mes", "08"],
      ["#ano", "29"],
      ["#cvc", "987"],
    ]);
  });
});

describe("preencherItem", () => {
  const pedir = (
    maos: ReturnType<typeof montar>["maos"],
    refs: ReadonlyArray<string>,
    valores: ReadonlyArray<string>,
  ) => {
    const origens: Array<string> = [];
    return maos
      .preencherItem({
        threadId: THREAD,
        tabId: TAB,
        refs,
        valores: async (origin) => {
          origens.push(origin);
          return { ok: true, label: "Loja", valores, segredos: valores };
        },
        validoMs: 60_000,
      })
      .then((resultado) => ({ resultado, origens }));
  };

  it("types a code split into boxes, redacted before it is on the page", async () => {
    const { estado, maos } = montar();
    const { resultado, origens } = await pedir(maos, ["#a", "#b", "#c"], ["739"]);
    expect(resultado).toEqual({ ok: true, label: "Loja", origin: "https://loja.test" });
    expect(origens).toEqual(["https://loja.test"]);
    expect(estado.escritas).toEqual([
      ["#a", "7"],
      ["#b", "3"],
      ["#c", "9"],
    ]);
    expect(estado.segredosAntes).toEqual([true, true, true]);
  });

  it("says to rename one when two items share a name, which passing it cannot tell apart", async () => {
    const { maos } = montar();
    const resultado = await maos.preencherItem({
      threadId: THREAD,
      tabId: TAB,
      refs: ["#a"],
      valores: async () => ({
        ok: false,
        reason: "ambiguous",
        labels: ["Banco", "Casa", "banco"],
      }),
      validoMs: 60_000,
    });
    expect(resultado).toEqual({
      erro: "Several items fit this site. Pass `item`: Casa. More than one is called Banco: ask the user to rename one in Settings, Vault.",
    });
  });

  it("does not even ask the vault for a field inside another site's frame", async () => {
    const { estado, maos } = montar({ "#a": "https://mau.test/caixa" });
    const { resultado, origens } = await pedir(maos, ["#a"], ["7391"]);
    expect(resultado).toHaveProperty("erro");
    expect(origens).toEqual([]);
    expect(estado.escritas).toEqual([]);
  });

  it("never quotes the value when the page fails, and clears what it typed", async () => {
    const { estado, maos } = montar();
    estado.falharEm = "#b";
    const { resultado } = await pedir(maos, ["#a", "#b"], ["7391", "Rua Inventada 12"]);
    expect(JSON.stringify(resultado)).not.toMatch(/7391|Inventada/);
    expect(estado.escritas.slice(-2)).toEqual([
      ["#a", ""],
      ["#b", ""],
    ]);
  });
});

it.each([
  [undefined, "images"],
  [true, "scripts stay off on this site, on every page"],
] as const)("um item pessoal (%s) deixa ver o resto do domínio", async (pessoal, recusa) => {
  const outra = `${THREAD}\u0000tab-2`;
  seguirAba(CHAVE, { perfil: "p", pagina: paginaEm("https://loja.test") });
  seguirAba(outra, {
    perfil: "p",
    pagina: paginaEm("https://pagar.loja.test"),
    textos: async () => ["Encomenda 12"],
  });
  const { maos } = montar();
  await maos.preencherItem({
    threadId: THREAD,
    tabId: TAB,
    refs: ["#nif"],
    valores: async () => ({
      ok: true,
      label: "Eu",
      valores: ["245678901"],
      segredos: ["245678901"],
      ...(pessoal && { pessoal }),
    }),
    // The clock here starts in 1970, and the rule reads the real one.
    validoMs: 4_000_000_000_000,
  });
  const pedido = { chave: outra, documentoAtual: async () => "l1" };
  await expect(guardaDoCofre({ ...pedido, operation: "evaluate" })).rejects.toThrow(recusa);
  const leitura = await guardaDoCofre({ ...pedido, operation: "snapshot" });
  expect(leitura === undefined).toBe(pessoal === true);
});

describe("scripts do agente antes de escrever", () => {
  const LOJA = "https://loja.test";

  it("o cartão não entra numa página onde correram scripts, antes ou depois do pedido", async () => {
    seguirAba(CHAVE, { perfil: "p", pagina: paginaEm(LOJA) });
    const { maos, estado } = montar();
    const preparacao = await preparar(maos);
    marcarScript(CHAVE);
    expect(await entrar(maos, preparacao)).toMatchObject({
      _tag: "NaoEntrou",
      motivo: expect.stringContaining("correu scripts neste site"),
    });
    expect(
      await maos.preparar({ threadId: THREAD, tabId: TAB, fields: FIELDS, submit: "#pagar" }),
    ).toEqual({ erro: expect.stringContaining("opened the page again") });
    expect(estado.escritas).toEqual([]);
    expect(await entrar(maos, await preparar(maos))).toMatchObject({ _tag: "Submetido" });
  });

  it("um código só entra depois de limpar o site, e o cofre nem é perguntado", async () => {
    seguirAba(CHAVE, { perfil: "p", pagina: paginaEm(LOJA) });
    const { maos, estado } = montar();
    let perguntas = 0;
    const preencher = () =>
      maos.preencherItem({
        threadId: THREAD,
        tabId: TAB,
        refs: ["#pin"],
        valores: async () => {
          perguntas += 1;
          return { ok: true, label: "Banco", valores: ["482913"], segredos: ["482913"] };
        },
        validoMs: 60_000,
      });
    marcarScript(CHAVE);
    // Reloading is not enough: the next page can open from a file the script changed.
    documentoNovo(CHAVE, "loader-2");
    expect(await preencher()).toEqual({ erro: expect.stringContaining("opened the page again") });
    expect([perguntas, estado.escritas, estado.limpezas]).toEqual([0, [], [[LOJA]]]);
    expect(await preencher()).toMatchObject({ ok: true });
    expect(estado.escritas).toEqual([["#pin", "482913"]]);
  });

  it("nada entra se houver um trabalhador que a página limpa não criou", async () => {
    seguirAba(CHAVE, { perfil: "p", pagina: paginaEm(LOJA) });
    const { maos, estado } = montar();
    const preparacao = await preparar(maos);
    estado.trabalhadorNovo = true;
    expect(await entrar(maos, preparacao)).toMatchObject({ _tag: "NaoEntrou" });
    limparGuarda();
    seguirAba(CHAVE, { perfil: "p", pagina: paginaEm(LOJA) });
    const pedido = {
      threadId: THREAD,
      tabId: TAB,
      refs: ["#pin"],
      valores: async () =>
        ({ ok: true, label: "Banco", valores: ["482913"], segredos: ["482913"] }) as const,
      validoMs: 60_000,
    };
    expect(await maos.preencherItem(pedido)).toEqual({
      erro: expect.stringContaining("background worker"),
    });
    expect(estado.escritas).toEqual([]);
  });
});
