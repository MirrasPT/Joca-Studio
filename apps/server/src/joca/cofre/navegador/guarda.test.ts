// JOCA: COFRE-SRV
// oxlint-disable effecttsgo/node-builtin-import -- reads the source tree and a temporary folder.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import {
  JOCA_PREVIEW_OPEN_TOOL,
  PREVIEW_AUTOMATION_SERVER_OPERATIONS,
  type PreviewAutomationOperation,
} from "@t3tools/contracts";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { PreviewToolkit } from "../../../mcp/toolkits/preview/tools.ts";
import { PreviewControlsToolkit } from "../../../mcp/toolkits/previewControls/tools.ts";
import { toolkit as conteudo } from "../../conteudo/mcp.ts";
import {
  abrirAba,
  confirmarSite,
  correrSobGuarda,
  documentoNovo,
  guardaDoCofre,
  haScripts,
  largarAba,
  lembrarEm,
  limparGuarda,
  listaPorAvisar,
  marcarScript,
  molduraNavegou,
  OPERACOES,
  paginaCarregou,
  porqueNaoEscreve,
  prepararSite,
  seguirAba,
  seguirLeitura,
  selarAba,
  selarDocumento,
  selarLogin,
  selarOrigens,
  siteLimpo,
  verQuadro,
} from "./guarda.ts";
import { JOCA_SEGREDOS_TTL_MS } from "../tipos.ts";
import { passwordBanal } from "./banais.ts";
import { limparSegredos, registarSegredos } from "./redigir.ts";
import { paginaEm } from "./testkit.ts";

const CHAVE = "thread-1\u0000tab-1";
const OUTRA = "thread-1\u0000tab-2";

afterEach(() => {
  vi.useRealTimers();
  limparGuarda();
  limparSegredos();
});

const mensagemDe = async (promessa: Promise<unknown>) => {
  try {
    await promessa;
  } catch (error) {
    return (error as { readonly message: string; readonly tag: string }).message;
  }
  return undefined;
};

describe("guardaDoCofre", () => {
  it("uma aba selada recusa tudo menos status, com a razão para o agente", async () => {
    selarAba(CHAVE);
    for (const operation of [
      "snapshot",
      "evaluate",
      "click",
      "type",
      "recordingStart",
      "navigate",
      "waitFor",
      "fillLogin",
    ] as const) {
      expect(await mensagemDe(guardaDoCofre({ chave: CHAVE, operation }))).toBe(
        "Joca Studio is entering saved data in this tab; browser reads are paused.",
      );
    }
    await expect(guardaDoCofre({ chave: CHAVE, operation: "status" })).resolves.toBeUndefined();
    // Outras abas não são tocadas.
    await expect(
      guardaDoCofre({ chave: "thread-1\u0000tab-2", operation: "evaluate" }),
    ).resolves.toBeUndefined();
    abrirAba(CHAVE);
    await expect(guardaDoCofre({ chave: CHAVE, operation: "click" })).resolves.toBeUndefined();
  });

  it("no documento selado recusa scripts e gravações e tira a imagem ao snapshot", async () => {
    selarDocumento(CHAVE, "loader-1");
    const documentoAtual = async () => "loader-1";
    for (const operation of ["evaluate", "recordingStart"] as const) {
      expect(await mensagemDe(guardaDoCofre({ chave: CHAVE, operation, documentoAtual }))).toEqual(
        expect.stringContaining("stay off on this site"),
      );
    }
    await expect(
      guardaDoCofre({ chave: CHAVE, operation: "snapshot", documentoAtual }),
    ).resolves.toEqual({ pixelsRequired: false });
    await expect(
      guardaDoCofre({ chave: CHAVE, operation: "click", documentoAtual }),
    ).resolves.toBeUndefined();
  });

  it("num documento novo tudo volta (o texto continua limpo pelo redigir)", async () => {
    selarDocumento(CHAVE, "loader-1");
    const documentoAtual = async () => "loader-2";
    await expect(
      guardaDoCofre({ chave: CHAVE, operation: "evaluate", documentoAtual }),
    ).resolves.toBeUndefined();
    await expect(
      guardaDoCofre({ chave: CHAVE, operation: "snapshot", documentoAtual }),
    ).resolves.toBeUndefined();
  });

  it("sem resposta do documento conta como selado (falha fechada)", async () => {
    selarDocumento(CHAVE, "loader-1");
    const documentoAtual = () => Promise.reject(new Error("CDP gone"));
    expect(
      await mensagemDe(guardaDoCofre({ chave: CHAVE, operation: "evaluate", documentoAtual })),
    ).toContain("stay off on this site");
  });

  it("só pergunta pelo documento quando a aba tem algum selado", async () => {
    let perguntas = 0;
    const documentoAtual = async () => {
      perguntas += 1;
      return "loader-1";
    };
    await guardaDoCofre({ chave: CHAVE, operation: "evaluate", documentoAtual });
    await guardaDoCofre({ chave: CHAVE, operation: "snapshot", documentoAtual });
    expect(perguntas).toBe(0);
  });
});

const BANCO = "https://banco.test";
const LOJA = "https://loja.test";
const AGORA = Date.parse("2026-12-22T10:00:00.000Z");
const PERFIL = "server:default";
const abrir = (
  chave: string,
  enderecos: string | ReadonlyArray<string>,
  resto: Partial<Parameters<typeof seguirAba>[1]> = {},
) => {
  const aba = { molduras: [enderecos].flat(), documento: `${chave}-1` };
  let vista = aba.molduras;
  let feita = paginaEm(...vista);
  const atual = () => {
    if (vista !== aba.molduras) {
      vista = aba.molduras;
      feita = paginaEm(...vista);
    }
    return feita;
  };
  const pagina = { mainFrame: () => atual().mainFrame(), frames: () => atual().frames() };
  seguirAba(chave, { perfil: PERFIL, pagina, ...resto });
  documentoNovo(chave, aba.documento);
  return {
    ir: (documento: string, ...para: ReadonlyArray<string>) => {
      aba.documento = documento;
      if (para.length > 0) aba.molduras = [...para];
      documentoNovo(chave, documento);
      for (const url of para) molduraNavegou(chave, url);
    },
    pedido: (operation: PreviewAutomationOperation, pedido: object = {}) => ({
      chave,
      operation,
      pedido,
      documentoAtual: async () => aba.documento,
    }),
    pedir: (operation: PreviewAutomationOperation, pedido: object = {}) =>
      mensagemDe(
        guardaDoCofre({ chave, operation, pedido, documentoAtual: async () => aba.documento }),
      ),
  };
};
const fechar = (chave = CHAVE) => selarOrigens(chave, [BANCO], AGORA + 60_000);

describe("um site fechado", () => {
  it("fecha em todas as abas e chats do perfil, molduras incluídas, até ao prazo", async () => {
    vi.setSystemTime(AGORA);
    const banco = abrir(CHAVE, `${BANCO}/pin`);
    const outroChat = abrir("thread-2\u0000tab-1", `${BANCO}/perfil`);
    const moldura = abrir(OUTRA, [`${LOJA}/`, `${BANCO}/`]);
    const loja = abrir("thread-1\u0000tab-3", `${LOJA}/`);
    const outroPerfil = abrir("thread-1\u0000tab-4", `${BANCO}/`, { perfil: "isolated:1" });
    fechar();
    for (const aba of [banco, outroChat, moldura])
      expect(await aba.pedir("evaluate")).toContain("stay off on this site");
    await expect(guardaDoCofre(outroChat.pedido("snapshot"))).resolves.toEqual({
      pixelsRequired: false,
    });
    for (const aba of [loja, outroPerfil]) expect(await aba.pedir("evaluate")).toBeUndefined();
    vi.setSystemTime(AGORA + 60_000);
    expect(await banco.pedir("evaluate")).toBeUndefined();
  });

  it("uma janela sem endereço próprio é de todos os sites", async () => {
    vi.setSystemTime(AGORA);
    abrir(CHAVE, `${BANCO}/pin`);
    const janelas = ["about:blank", "about:srcdoc", `blob:${LOJA}/1`, "data:text/html,x", ""].map(
      (endereco, indice) => abrir(`thread-1\u0000janela-${indice}`, endereco),
    );
    for (const janela of janelas) expect(await janela.pedir("evaluate")).toBeUndefined();
    fechar();
    for (const janela of janelas) expect(await janela.pedir("evaluate")).toContain("stay off");
  });

  it("uma moldura em branco é dos sites que a página já mostrou", async () => {
    vi.setSystemTime(AGORA);
    abrir(CHAVE, `${BANCO}/pin`);
    const semBanco = abrir(OUTRA, [`${LOJA}/`, "about:blank"]);
    const comBanco = abrir("thread-1\u0000tab-3", [`${LOJA}/`, `${BANCO}/`]);
    comBanco.ir("l2", `${LOJA}/`, "about:blank");
    fechar();
    expect(await semBanco.pedir("evaluate")).toBeUndefined();
    expect(await comBanco.pedir("evaluate")).toContain("stay off");
  });

  it("copiar, cortar e arrastar são recusados, e colar em qualquer página", async () => {
    vi.setSystemTime(AGORA);
    const banco = abrir(CHAVE, `${BANCO}/pin`);
    const loja = abrir(OUTRA, `${LOJA}/`);
    fechar();
    for (const pedido of [
      { key: "c", modifiers: ["Control"] },
      { key: "X", modifiers: ["Meta"] },
      { key: "KeyC", modifiers: ["Control"] },
      { key: "Control+Shift+c" },
      { key: "ControlOrMeta+x" },
      { key: "Insert", modifiers: ["Control"] },
      { key: "Delete", modifiers: ["Shift"] },
      { key: "Copy" },
    ]) {
      expect(await banco.pedir("press", pedido)).toContain("stay off on this site");
      expect(await loja.pedir("press", pedido)).toBeUndefined();
    }
    for (const pedido of [
      { key: "v", modifiers: ["Control"] },
      { key: "ControlOrMeta+Shift+KeyV" },
      { key: "Insert", modifiers: ["Shift"] },
      { key: "Paste" },
    ])
      for (const aba of [banco, loja]) expect(await aba.pedir("press", pedido)).toContain("Paste");
    expect(await banco.pedir("drag", { source: "aria-ref=e1" })).toContain("drag");
    for (const pedido of [
      { key: "Enter" },
      { key: "c" },
      { key: "v" },
      { key: "a", modifiers: ["Control"] },
      { key: "Tab", modifiers: ["Shift"] },
    ])
      expect(await banco.pedir("press", pedido)).toBeUndefined();
  });

  it("só aceita as referências da leitura, porque um seletor livre adivinha o valor", async () => {
    vi.setSystemTime(AGORA);
    const banco = abrir(CHAVE, `${BANCO}/pin`);
    fechar();
    const recusados = [
      ["waitFor", { locator: '#pin[value^="4"]' }],
      ["waitFor", { selector: "#pin" }],
      ["waitFor", { text: "Codigo: 4" }],
      ["waitFor", { locator: "aria-ref=e1", urlIncludes: "c1=4" }],
      ["waitFor", { locator: 'aria-ref=e1 >> [value^="4"]' }],
      ["click", { locator: "text=4829" }],
    ] as const;
    for (const [operation, pedido] of recusados)
      expect(await banco.pedir(operation, pedido)).toContain("only element refs");
    expect(await banco.pedir("waitFor", { locator: "aria-ref=t3-1-e4" })).toBeUndefined();
    expect(await banco.pedir("click", { locator: "aria-ref=t3-1-e4" })).toBeUndefined();
    expect(
      await banco.pedir("type", { locator: "aria-ref=t3-1-e4", text: "Lisboa" }),
    ).toBeUndefined();
  });

  it("uma operação que ninguém pôs na regra é recusada", async () => {
    abrir(CHAVE, `${LOJA}/`);
    expect(
      await mensagemDe(
        guardaDoCofre({
          chave: CHAVE,
          operation: "novidade" as PreviewAutomationOperation,
          documentoAtual: async () => "l1",
        }),
      ),
    ).toContain("is refused");
  });
});

describe("os outros endereços do mesmo site", () => {
  const endereco = (nome: string) => abrir(`thread-1\u0000${nome}`, nome);
  const LER = ["snapshot", "recordingStart", "evaluate"] as const;
  /** Which of these the tab refuses; a snapshot counts when it goes without a picture. */
  const fechadas = async (aba: ReturnType<typeof abrir>) => {
    const semImagem = (await guardaDoCofre(aba.pedido("snapshot"))) !== undefined;
    const recusa = await Promise.all(
      LER.slice(1).map(async (operacao) => (await aba.pedir(operacao)) !== undefined),
    );
    return LER.filter((_, i) => [semImagem, ...recusa][i]);
  };

  it.each([
    [
      "um PIN",
      (chave: string, origem: string) => selarOrigens(chave, [origem], AGORA + 60_000),
      LER,
    ],
    [
      "dados pessoais",
      (chave: string, origem: string) => selarOrigens(chave, [origem], AGORA + 60_000, "endereco"),
      ["evaluate"],
    ],
    [
      "uma palavra-passe",
      (chave: string, origem: string) =>
        selarLogin(chave, origem, "Hunter2-Teste", AGORA + 60_000)(`${chave}-1`),
      ["evaluate"],
    ],
  ])("%s: o que fecha no resto do domínio", async (_, escrever, resto) => {
    vi.setSystemTime(AGORA);
    const daqui = abrir(CHAVE, "https://conta.exemplo.test/", { procurar: async () => null });
    const doSite = ["https://exemplo.test/", "https://www.exemplo.test:8443/"].map(endereco);
    const deFora = ["https://outroexemplo.test/", "https://exemplo.test.mau.test/"].map(endereco);
    escrever(CHAVE, "https://conta.exemplo.test");
    expect(await fechadas(daqui)).toEqual(LER);
    for (const aba of doSite) expect(await fechadas(aba)).toEqual(resto);
    for (const aba of deFora) expect(await fechadas(aba)).toEqual([]);
  });

  it.each([
    ["https://a.github.io", "https://b.github.io", false],
    ["https://loja.exemplo.co.uk", "https://outra.co.uk", false],
    ["http://127.0.0.1:3000", "http://127.0.0.1:4000", false],
    ["http://192.0.2.10", "http://192.0.2.11", false],
    ["http://localhost:3000", "http://localhost:4000", false],
    ["http://conta.localhost:3000", "http://app.localhost:3000", true],
  ])("%s e %s", async (um, outro, mesmo) => {
    vi.setSystemTime(AGORA);
    const aba = endereco(outro);
    abrir(CHAVE, um);
    selarOrigens(CHAVE, [um], AGORA + 60_000);
    expect((await aba.pedir("evaluate")) !== undefined).toBe(mesmo);
  });

  it("um script num deles suja os outros, e limpam-se todos", async () => {
    const www = abrir(CHAVE, "https://www.exemplo.test/");
    const raiz = abrir(OUTRA, "https://exemplo.test/");
    marcarScript(CHAVE);
    const limpar = vi.fn(async () => {});
    expect(haScripts(OUTRA, ["https://exemplo.test"])).toBe(true);
    expect(siteLimpo(OUTRA, ["https://exemplo.test"])).toBe(false);
    expect(await prepararSite(OUTRA, ["https://exemplo.test"], limpar)).toContain(
      "Close tab tab-1",
    );
    www.ir("w2", `${LOJA}/`);
    raiz.ir("r2");
    expect(await prepararSite(OUTRA, ["https://exemplo.test"], limpar)).toContain("Fill in again");
    expect(limpar).toHaveBeenCalledWith(["https://exemplo.test", "https://www.exemplo.test"]);
    expect(siteLimpo(OUTRA, ["https://exemplo.test"])).toBe(true);
  });
});

describe("uma página que mostra o que o cofre escreveu", () => {
  it("em qualquer site não dá imagem, gravação nem script enquanto o mostrar", async () => {
    vi.setSystemTime(AGORA);
    registarSegredos(["245678901"], AGORA);
    let texto = "Encomenda 12";
    const textos = vi.fn(async () => [texto]);
    const aoFechar = vi.fn();
    const aba = abrir(CHAVE, `${LOJA}/resumo`, { textos, aoFechar });
    const estado = async () => [
      await guardaDoCofre(aba.pedido("snapshot")),
      (await aba.pedir("recordingStart")) === undefined,
      (await aba.pedir("evaluate")) === undefined,
      (await aba.pedir("waitFor", { text: "2456" })) === undefined,
      await verQuadro(CHAVE),
    ];
    const aberta = [undefined, true, true, true, "sim"];
    await verQuadro(CHAVE);
    expect(await estado()).toEqual(aberta);
    expect(aoFechar).not.toHaveBeenCalled();
    texto = "NIF: 245 678 901";
    expect(await estado()).toEqual([{ pixelsRequired: false }, false, false, false, "nao"]);
    expect(aoFechar).toHaveBeenCalled();
    // The value came while it ran.
    texto = "";
    const resposta = correrSobGuarda(aba.pedido("evaluate"), async () => (texto = "245678901"));
    expect(await mensagemDe(resposta)).toContain("its result was dropped");
    texto = "Encomenda 12";
    // The frame could have been drawn while the value was there.
    expect(await verQuadro(CHAVE)).toBe("mudou");
    expect(await estado()).toEqual(aberta);
  });

  it("uma imagem da gravação só serve se a página não mudou desde a última pergunta", async () => {
    vi.setSystemTime(AGORA);
    let mudancas = "1";
    const extra = { textos: async () => ["Encomenda 12"], mudancas: async () => mudancas };
    abrir(CHAVE, `${LOJA}/`, extra);
    expect(await verQuadro(CHAVE)).toBe("sim");
    registarSegredos(["245678901"], AGORA);
    expect([await verQuadro(CHAVE), await verQuadro(CHAVE)]).toEqual(["mudou", "sim"]);
    // Shown and gone between two questions.
    mudancas = "3";
    expect([await verQuadro(CHAVE), await verQuadro(CHAVE)]).toEqual(["mudou", "sim"]);
    abrir(OUTRA, `${LOJA}/`, { ...extra, mudancas: () => Promise.reject(new Error("gone")) });
    expect([await verQuadro(OUTRA), await verQuadro(OUTRA)]).toEqual(["mudou", "mudou"]);
  });

  it("um PDF não dá imagem nem gravação no domínio onde se escreveu, e noutro dá", async () => {
    vi.setSystemTime(AGORA);
    let ilegivel = true;
    const extra = { textos: async () => [""], ilegivel: async () => ilegivel };
    const fatura = abrir(CHAVE, "https://faturas.loja.test/f.pdf", extra);
    const fora = abrir(OUTRA, `${BANCO}/f.pdf`, extra);
    expect(await guardaDoCofre(fatura.pedido("snapshot"))).toBeUndefined();
    selarOrigens(CHAVE, [LOJA], AGORA + 60_000, "endereco");
    expect(await guardaDoCofre(fatura.pedido("snapshot"))).toEqual({
      pixelsRequired: false,
      aviso: expect.stringContaining("Ask the user to open it themselves"),
    });
    expect(await fatura.pedir("recordingStart")).toContain("PDF");
    expect(await verQuadro(CHAVE)).toBe("nao");
    expect(await guardaDoCofre(fora.pedido("snapshot"))).toBeUndefined();
    expect(await fora.pedir("recordingStart")).toBeUndefined();
    ilegivel = false;
    expect(await guardaDoCofre(fatura.pedido("snapshot"))).toBeUndefined();
  });

  it("um PDF numa janela sem endereço próprio também o diz na leitura", async () => {
    vi.setSystemTime(AGORA);
    const aba = abrir(CHAVE, `blob:${LOJA}/1234`, { ilegivel: async () => true });
    selarOrigens(CHAVE, [LOJA], AGORA + 60_000);
    expect(await guardaDoCofre(aba.pedido("snapshot"))).toEqual({
      pixelsRequired: false,
      aviso: expect.stringContaining("Ask the user to open it themselves"),
    });
    expect(await aba.pedir("recordingStart")).toContain("PDF");
  });

  it("o que se lê conta como de todos os sites que o separador mostrou enquanto se lia", () => {
    const aba = abrir(CHAVE, `${LOJA}/`);
    const daLoja = seguirLeitura(CHAVE)();
    expect([daLoja("*.loja.test"), daLoja("*.banco.test")]).toEqual([true, false]);
    const acabar = seguirLeitura(CHAVE);
    molduraNavegou(CHAVE, `${BANCO}/pin`);
    aba.ir("l2", `${LOJA}/`);
    expect(acabar()("*.banco.test")).toBe(true);
    expect(seguirLeitura(CHAVE)()("*.banco.test")).toBe(false);
    expect(seguirLeitura("nobody")()("*.banco.test")).toBe(true);
  });

  it("uma página sem endereço, como a que fica depois de rebentar, não diz que se escreveu nela", async () => {
    vi.setSystemTime(AGORA);
    const aba = abrir(CHAVE, "about:blank");
    selarOrigens(OUTRA, [LOJA], AGORA + 60_000);
    selarOrigens(CHAVE, [LOJA], AGORA + 60_000);
    const porque = await aba.pedir("evaluate");
    expect(porque).toContain("no address of its own");
    expect(porque).not.toContain("on this site");
  });

  it("sem resposta fica fechada, e usar as referências não depende dela", async () => {
    vi.setSystemTime(AGORA);
    registarSegredos(["245678901"], AGORA);
    const textos = vi.fn(() => Promise.reject(new Error("gone")));
    const aba = abrir(CHAVE, `${LOJA}/`, { textos });
    expect(await aba.pedir("click", { locator: "aria-ref=e1" })).toBeUndefined();
    expect(textos).not.toHaveBeenCalled();
    expect(await aba.pedir("evaluate")).toContain("did not say");
    expect(await verQuadro(CHAVE)).toBe("nao");
  });
});

describe("depois do prazo", () => {
  it.each([
    ["uma palavra-passe", () => selarLogin(CHAVE, BANCO, "Hunter2-Teste", AGORA + 60_000)("l1")],
    [
      "um PIN",
      () => {
        fechar();
        selarDocumento(CHAVE, "l1", AGORA + 60_000);
      },
    ],
  ])("a página onde se escreveu %s fica fechada enquanto estiver aberta", async (_, escrever) => {
    vi.setSystemTime(AGORA);
    const aba = abrir(CHAVE, `${BANCO}/entrar`, { procurar: async () => null });
    const filha = abrir(OUTRA, `${BANCO}/ajuda`, {
      procurar: async () => null,
      abertaPor: CHAVE,
    });
    aba.ir("l1");
    escrever();
    vi.setSystemTime(AGORA + 60_000);
    expect(await aba.pedir("evaluate")).toContain("on this page");
    // What it entered is no longer known, so nothing can clean the text.
    await expect(guardaDoCofre(aba.pedido("snapshot"))).resolves.toEqual({
      pixelsRequired: false,
      semTexto: true,
    });
    // A window it opened reaches into it.
    expect(await filha.pedir("evaluate")).toContain("The page open in tab tab-1");
    aba.ir("l2", `${BANCO}/painel`);
    expect([await aba.pedir("evaluate"), await filha.pedir("evaluate")]).toEqual([
      undefined,
      undefined,
    ]);
  });
});

describe("o que já corria quando o site fecha", () => {
  it.each([
    ["waitFor", { text: "Codigo: 4" }],
    ["evaluate", {}],
    ["snapshot", {}],
    ["click", { locator: '[value^="4"]' }],
  ] as const)("%s é largado na hora, sem esperar pelo fim", async (operation, pedido) => {
    vi.setSystemTime(AGORA);
    abrir(CHAVE, `${BANCO}/pin`);
    const outra = abrir(OUTRA, `${BANCO}/perfil`);
    const comecou = Promise.withResolvers<void>();
    const resposta = mensagemDe(
      correrSobGuarda(outra.pedido(operation, pedido), () => {
        comecou.resolve();
        return new Promise(() => {});
      }),
    );
    await comecou.promise;
    fechar();
    expect(await resposta).toContain("its result was dropped");
  });

  it("uma leitura na aba onde o cofre começa a escrever também", async () => {
    const aba = abrir(CHAVE, `${LOJA}/`);
    const comecou = Promise.withResolvers<void>();
    const resposta = mensagemDe(
      correrSobGuarda(aba.pedido("snapshot"), () => {
        comecou.resolve();
        return new Promise(() => {});
      }),
    );
    await comecou.promise;
    selarAba(CHAVE);
    expect(await resposta).toContain("browser reads are paused");
  });

  it("avisa a aba que chega a um site fechado e a que já lá estava", () => {
    vi.setSystemTime(AGORA);
    const fechadas: Array<string> = [];
    abrir(CHAVE, `${BANCO}/pin`, { aoFechar: () => fechadas.push("banco") });
    const loja = abrir(OUTRA, `${LOJA}/`, { aoFechar: () => fechadas.push("loja") });
    fechar();
    expect(fechadas).toEqual(["banco"]);
    loja.ir("l2", `${BANCO}/perfil`);
    expect(fechadas).toContain("loja");
  });
});

describe("uma palavra-passe", () => {
  const entrar = (chave = CHAVE, fim: string | null = `${chave}-1`) =>
    selarLogin(chave, BANCO, "Hunter2-Teste", AGORA + 60_000)(fim);

  it("fecha o site enquanto a página onde foi escrita estiver aberta; os scripts até ao prazo", async () => {
    vi.setSystemTime(AGORA);
    const procurar = async () => null;
    const banco = abrir(CHAVE, `${BANCO}/entrar`, { procurar });
    const outra = abrir(OUTRA, `${BANCO}/outra`, { procurar });
    const loja = abrir("thread-1\u0000tab-3", `${LOJA}/`, { procurar });
    const DE_VOLTA = ["snapshot", "recordingStart", "waitFor", "drag"] as const;
    const ler = (aba: typeof banco) =>
      Promise.all(DE_VOLTA.map((operation) => aba.pedir(operation, { text: "Olá" })));
    entrar();
    expect(await banco.pedir("evaluate")).toContain("The page open in this tab holds a password");
    expect(await outra.pedir("evaluate")).toContain("The page open in tab tab-1 holds a password");
    banco.ir("painel", `${BANCO}/painel`);
    for (const aba of [banco, outra]) {
      expect(await ler(aba)).toEqual(DE_VOLTA.map(() => undefined));
      expect(await aba.pedir("evaluate")).toContain("scripts stay off on this site, on every page");
    }
    expect(await loja.pedir("evaluate")).toBeUndefined();
    // The page the browser kept comes back whole.
    banco.ir(`${CHAVE}-1`, `${BANCO}/entrar`);
    for (const aba of [banco, outra])
      expect(await aba.pedir("recordingStart")).toContain("holds a password");
    largarAba(CHAVE);
    expect(await ler(outra)).toEqual(DE_VOLTA.map(() => undefined));
    vi.setSystemTime(AGORA + 60_000);
    expect(await outra.pedir("evaluate")).toBeUndefined();
  });

  it("um script que acaba num site onde já se entrou não traz o resultado", async () => {
    vi.setSystemTime(AGORA);
    const banco = abrir(CHAVE, `${BANCO}/entrar`, { procurar: async () => null });
    entrar();
    banco.ir("painel", `${BANCO}/painel`);
    const loja = abrir(OUTRA, `${LOJA}/`, { procurar: async () => null });
    const resposta = correrSobGuarda(loja.pedido("evaluate"), async () => {
      loja.ir("l2", `${BANCO}/painel`);
      return "lido";
    });
    expect(await mensagemDe(resposta)).toContain("its result was dropped");
  });

  it("um aviso aberto noutra aba do site diz-se, sem esperar pela página", async () => {
    vi.setSystemTime(AGORA);
    const banco = abrir(CHAVE, `${BANCO}/entrar`, { procurar: async () => null });
    const procurar = vi.fn(async () => null);
    abrir(OUTRA, `${BANCO}/outra`, { procurar, temAviso: () => true });
    entrar();
    banco.ir("painel", `${BANCO}/painel`);
    expect(await banco.pedir("recordingStart")).toContain("A dialog is open in tab tab-2");
    expect(procurar).not.toHaveBeenCalled();
  });

  it.each([
    ["campo", "guardada noutra aba"],
    ["guardada", "no browser"],
    ["sem resposta", "e a página não responde"],
  ])("não abre se ficou: %s (%s)", async (onde) => {
    vi.setSystemTime(AGORA);
    const banco = abrir(CHAVE, `${BANCO}/entrar`, {
      procurar: async () => {
        if (onde === "sem resposta") throw new Error("gone");
        return onde as "campo";
      },
    });
    const outra = abrir(OUTRA, `${BANCO}/outra`, { procurar: async () => null });
    entrar();
    banco.ir("painel", `${BANCO}/painel`);
    for (const aba of [banco, outra]) expect(await aba.pedir("evaluate")).toContain("stay off");
  });

  it("sem saber em que página entrou, fica fechado até ao prazo", async () => {
    vi.setSystemTime(AGORA);
    const banco = abrir(CHAVE, `${BANCO}/entrar`, { procurar: async () => null });
    entrar(CHAVE, null);
    banco.ir("painel", `${BANCO}/painel`);
    expect(await banco.pedir("evaluate")).toContain("stay off");
  });
});

it("depois de um reinício os sites continuam fechados, e no disco não há valores", async () => {
  vi.setSystemTime(AGORA);
  const pasta = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "joca-sites-"));
  try {
    const ficheiro = NodePath.join(pasta, "sites.json");
    lembrarEm(ficheiro);
    abrir(CHAVE, `${LOJA}/entrar?pin=482913`, { perfil: "desktop:default", duraMais: true });
    marcarScript(CHAVE);
    selarOrigens(CHAVE, [BANCO], AGORA + 60_000);
    selarLogin(CHAVE, "https://app.test", "Hunter2-Teste", AGORA + 60_000);
    selarDocumento(CHAVE, "cartao");
    const texto = NodeFS.readFileSync(ficheiro, "utf8");
    expect(texto).toContain("*.banco.test");
    expect(texto).not.toMatch(/Hunter2|482913|entrar/);

    limparGuarda();
    lembrarEm(ficheiro);
    const banco = abrir(OUTRA, `${BANCO}/perfil`, { perfil: "desktop:default" });
    const app = abrir("thread-2\u0000tab-1", "https://app.test/", { perfil: "desktop:default" });
    const loja = abrir(CHAVE, `${LOJA}/entrar`, { perfil: "desktop:default" });
    await expect(guardaDoCofre(banco.pedido("snapshot"))).resolves.toEqual({
      pixelsRequired: false,
      semTexto: true,
    });
    expect(await app.pedir("evaluate")).toContain("stay off");
    // The page the script ran in is still the same one.
    expect(haScripts(CHAVE, [LOJA])).toBe(true);
    loja.ir("cartao");
    expect(await loja.pedir("evaluate")).toContain("stay off");
  } finally {
    NodeFS.rmSync(pasta, { recursive: true, force: true });
  }
});

describe("a lista no disco", () => {
  const comLista = async (correr: (ficheiro: string) => Promise<void>) => {
    vi.setSystemTime(AGORA);
    const pasta = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "joca-sites-"));
    try {
      await correr(NodePath.join(pasta, "sites.json"));
    } finally {
      NodeFS.rmSync(pasta, { recursive: true, force: true });
    }
  };
  const reiniciar = (ficheiro: string) => {
    limparGuarda();
    lembrarEm(ficheiro);
  };

  it("depois de entrar e reiniciar, vê-se a página e só os scripts ficam fechados", () =>
    comLista(async (ficheiro) => {
      lembrarEm(ficheiro);
      const procurar = async () => null;
      const antes = abrir(CHAVE, `${BANCO}/entrar`, { procurar, duraMais: true });
      selarLogin(CHAVE, BANCO, "Hunter2-Teste", AGORA + 60_000)(`${CHAVE}-1`);
      antes.ir("painel", `${BANCO}/painel`);
      paginaCarregou(CHAVE);
      await vi.waitFor(() =>
        expect(JSON.parse(NodeFS.readFileSync(ficheiro, "utf8")).sites).toEqual([]),
      );
      reiniciar(ficheiro);
      const depois = abrir(CHAVE, `${BANCO}/painel`, { duraMais: true });
      depois.ir("painel");
      await expect(guardaDoCofre(depois.pedido("snapshot"))).resolves.toBeUndefined();
      expect(await depois.pedir("evaluate")).toContain("scripts stay off on this site");
      expect(await depois.pedir("press", { key: "Control+v" })).toContain("Paste is off");
      // In the desktop app the page itself outlives the server, and going back shows the password.
      depois.ir(`${CHAVE}-1`, `${BANCO}/entrar`);
      await expect(guardaDoCofre(depois.pedido("snapshot"))).resolves.toEqual({
        pixelsRequired: false,
        semTexto: true,
      });
      vi.setSystemTime(AGORA + 60_000);
      depois.ir("painel-2", `${BANCO}/painel`);
      expect(await depois.pedir("evaluate")).toBeUndefined();
    }));

  it.each([
    ["cortada", '{"sites":[["server:def'],
    ["com zeros", "\0\0\0\0"],
    ["vazia", ""],
    ["null", "null"],
    ["com a forma errada", '{"sites":{},"documentos":[],"scripts":[]}'],
    ["com um prazo que não é número", '{"sites":[["p","o","nunca"]],"documentos":[],"scripts":[]}'],
  ])("%s, fecha todos os sites até ao prazo, também depois de outro reinício", (_, texto) =>
    comLista(async (ficheiro) => {
      NodeFS.writeFileSync(ficheiro, texto);
      for (const estragada of [true, false]) {
        reiniciar(ficheiro);
        expect([listaPorAvisar(), listaPorAvisar()]).toEqual([estragada, false]);
        const loja = abrir(CHAVE, `${LOJA}/`);
        expect(await loja.pedir("evaluate")).toContain("could not read its list");
        await expect(guardaDoCofre(loja.pedido("snapshot"))).resolves.toEqual({
          pixelsRequired: false,
          semTexto: true,
        });
      }
      vi.setSystemTime(AGORA + JOCA_SEGREDOS_TTL_MS);
      const loja = abrir(CHAVE, `${LOJA}/`);
      expect(await loja.pedir("evaluate")).toBeUndefined();
      // Where scripts ran was lost too, so a site is cleaned once before anything is entered.
      const limpar = vi.fn(async () => {});
      loja.ir("l2");
      expect(await prepararSite(CHAVE, [BANCO], limpar)).toContain("opened the page again");
      expect(await prepararSite(CHAVE, [BANCO], limpar)).toBeNull();
    }),
  );

  it("em falta, é o primeiro arranque", () =>
    comLista(async (ficheiro) => {
      lembrarEm(ficheiro);
      expect(listaPorAvisar()).toBe(false);
      expect(await abrir(CHAVE, `${LOJA}/`).pedir("evaluate")).toBeUndefined();
    }));

  it("a marca de um script sobrevive a recarregar, fechar a aba e reiniciar, até o site ser limpo", () =>
    comLista(async (ficheiro) => {
      lembrarEm(ficheiro);
      abrir(CHAVE, `${BANCO}/`).ir("l2");
      marcarScript(CHAVE);
      largarAba(CHAVE);
      reiniciar(ficheiro);
      const outra = abrir(OUTRA, `${BANCO}/`);
      const falha = vi.fn(async () => {
        throw new Error("disk");
      });
      expect(await prepararSite(OUTRA, [LOJA], falha)).toBeNull();
      expect(await prepararSite(OUTRA, [BANCO], falha)).toContain("could not clear");
      const limpar = vi.fn(async () => outra.ir("limpo"));
      expect(await prepararSite(OUTRA, [BANCO], limpar)).toContain("opened the page again");
      expect(limpar).toHaveBeenCalledWith([BANCO]);
      expect(await prepararSite(OUTRA, [BANCO], falha)).toBeNull();
      reiniciar(ficheiro);
      abrir(OUTRA, `${BANCO}/`);
      expect(await prepararSite(OUTRA, [BANCO], falha)).toBeNull();
    }));
});

describe("prepararSite", () => {
  const limpar = async () => {};

  it("não limpa com outra aba do site aberta, nem se uma lá chegar entretanto", async () => {
    const esta = abrir(CHAVE, `${BANCO}/`);
    const outra = abrir("thread-2\u0000tab-1", `${BANCO}/`);
    marcarScript(CHAVE);
    expect(await prepararSite(CHAVE, [BANCO], limpar)).toContain("Close a tab of another chat");
    outra.ir("o2", `${LOJA}/`);
    const chega = async () => outra.ir("o3", `${BANCO}/`);
    expect(await prepararSite(CHAVE, [BANCO], chega)).toContain("Close a tab of another chat");
    outra.ir("o4", `${LOJA}/`);
    const corre = async () => {
      outra.ir("o5", `${BANCO}/`);
      marcarScript("thread-2\u0000tab-1");
      outra.ir("o6", `${LOJA}/`);
      esta.ir("l2");
    };
    expect(await prepararSite(CHAVE, [BANCO], corre)).toContain("opened the page again");
    // The script ran while it was being cleaned.
    expect(siteLimpo(CHAVE, [BANCO])).toBe(false);
    await prepararSite(CHAVE, [BANCO], limpar);
    expect(siteLimpo(CHAVE, [BANCO])).toBe(true);
  });

  it("um trabalhador que nasceu depois da limpeza, ou nenhuma resposta, volta a marcar o site", async () => {
    abrir(CHAVE, `${BANCO}/`);
    await confirmarSite(CHAVE, [BANCO], async () => false);
    expect(siteLimpo(CHAVE, [BANCO])).toBe(true);
    for (const resposta of [async () => true, () => Promise.reject(new Error("gone"))]) {
      await confirmarSite(CHAVE, [BANCO], resposta);
      expect(siteLimpo(CHAVE, [BANCO])).toBe(false);
      await prepararSite(CHAVE, [BANCO], limpar);
      expect(siteLimpo(CHAVE, [BANCO])).toBe(true);
    }
  });

  it("à segunda recusa seguida sem culpa de um script, manda a pessoa preencher", async () => {
    abrir(CHAVE, `${BANCO}/`);
    const recusar = async () => {
      await confirmarSite(CHAVE, [BANCO], async () => true);
      return porqueNaoEscreve(CHAVE, [BANCO]);
    };
    marcarScript(CHAVE);
    expect(porqueNaoEscreve(CHAVE, [BANCO])).toContain("Scripts ran on this site");
    expect(await prepararSite(CHAVE, [BANCO], limpar)).toContain("retry");
    // The first time it is the site's own worker, whatever was refused before for a script.
    expect(await recusar()).toMatch(/background worker.*retry/);
    expect(await prepararSite(CHAVE, [BANCO], limpar)).toContain("ask the user to fill this in");
    expect(await recusar()).toContain("ask the user to fill this in");
    // Written at last: it starts again.
    selarOrigens(CHAVE, [BANCO], AGORA + 60_000);
    expect(await recusar()).toMatch(/background worker.*retry/);
    marcarScript(CHAVE);
    expect(await prepararSite(CHAVE, [BANCO], limpar)).toContain("Scripts ran on this site");
  });

  it("um script numa janela em branco marca os sites de quem a abriu, mesmo que já tenha fechado", () => {
    abrir(CHAVE, `${BANCO}/`);
    abrir(OUTRA, "about:blank", { abertaPor: CHAVE });
    abrir("thread-2\u0000tab-1", `${LOJA}/`);
    largarAba(CHAVE);
    marcarScript(OUTRA);
    largarAba(OUTRA);
    expect(siteLimpo("thread-2\u0000tab-1", [BANCO])).toBe(false);
    expect(siteLimpo("thread-2\u0000tab-1", [LOJA])).toBe(true);
  });
});

it("só uma palavra-passe banal num endereço deste computador deixa de ser segredo", () => {
  for (const origem of [
    "http://localhost:3000",
    "http://app.localhost",
    "http://127.0.0.1:8000",
    "http://[::1]:8000",
  ]) {
    expect(passwordBanal(origem, "admin")).toBe(true);
    expect(passwordBanal(origem, "Hunter2-Teste")).toBe(false);
  }
  for (const origem of [
    BANCO,
    "http://192.0.2.10",
    "http://localhost.exemplo.pt",
    "http://127.0.0.1.exemplo.pt",
  ])
    expect(passwordBanal(origem, "admin")).toBe(false);
});

describe("haScripts", () => {
  it("vale para a página onde o script correu e acaba quando ela recarrega", () => {
    const banco = abrir(CHAVE, `${BANCO}/`);
    expect(haScripts(CHAVE, [BANCO])).toBe(false);
    marcarScript(CHAVE);
    expect(haScripts(CHAVE, [BANCO])).toBe(true);
    expect(haScripts(CHAVE, [LOJA])).toBe(false);
    banco.ir("l2");
    expect(haScripts(CHAVE, [BANCO])).toBe(false);
    // A page the browser kept comes back with what the script left in it.
    banco.ir(`${CHAVE}-1`);
    expect(haScripts(CHAVE, [BANCO])).toBe(true);
  });

  it("vale para todos os chats do perfil, e passa às janelas que a aba abriu mesmo que ela feche", () => {
    abrir(CHAVE, `${BANCO}/`);
    const filha = abrir(OUTRA, `${BANCO}/`, { abertaPor: CHAVE });
    abrir("thread-2\u0000tab-1", `${BANCO}/`);
    abrir("thread-2\u0000tab-2", `${BANCO}/`, { perfil: "isolated:1" });
    marcarScript(CHAVE);
    expect(haScripts("thread-2\u0000tab-1", [BANCO])).toBe(true);
    expect(haScripts("thread-2\u0000tab-2", [BANCO])).toBe(false);
    largarAba(CHAVE);
    expect(haScripts(OUTRA, [BANCO])).toBe(true);
    filha.ir("m2");
    expect(haScripts(OUTRA, [BANCO])).toBe(false);
  });

  it("um script numa janela em branco conta para todos os sites", () => {
    abrir(CHAVE, `${BANCO}/`);
    abrir(OUTRA, "about:blank", { abertaPor: CHAVE });
    marcarScript(OUTRA);
    expect(haScripts(CHAVE, [BANCO])).toBe(true);
  });
});

describe("todas as portas perguntam à regra", () => {
  /** What each tool that touches the browser asks it to do. A new tool goes here, with its rule. */
  const FERRAMENTAS: Record<string, ReadonlyArray<PreviewAutomationOperation> | "enderecos"> = {
    preview_status: ["status"],
    preview_open: ["open"],
    preview_dialog: ["dialog"],
    preview_navigate: ["navigate"],
    preview_resize: ["resize"],
    preview_set_appearance: ["setColorScheme"],
    preview_snapshot: ["snapshot"],
    preview_act: ["click", "type", "press", "scroll", "hover", "select", "drag", "upload"],
    preview_evaluate: ["evaluate"],
    preview_fill_login: ["fillLogin"],
    preview_wait_for: ["waitFor"],
    preview_recording_start: ["recordingStart"],
    preview_recording_stop: ["recordingStop"],
    [JOCA_PREVIEW_OPEN_TOOL]: ["open", "navigate"],
    // Addresses and titles only, through `separadorParaOAgente`.
    t3_preview_list: "enderecos",
    t3_preview_close: ["close"],
  };

  it("cada ferramenta do browser está na lista, e cada operação na regra", () => {
    expect(
      [PreviewToolkit, PreviewControlsToolkit, conteudo]
        .flatMap(({ tools }) => Object.keys(tools))
        .sort(),
    ).toEqual(Object.keys(FERRAMENTAS).sort());
    const usadas = Object.values(FERRAMENTAS).flatMap((de) => (de === "enderecos" ? [] : de));
    expect(new Set(usadas)).toEqual(new Set(PREVIEW_AUTOMATION_SERVER_OPERATIONS));
    expect(new Set(Object.keys(OPERACOES))).toEqual(new Set(PREVIEW_AUTOMATION_SERVER_OPERATIONS));
  });

  it("mais nenhum ficheiro do servidor chega ao browser, seja como for que o importe", () => {
    const raiz = NodePath.join(import.meta.dirname, "../../..");
    // Any quoted module name: `import … from`, `import()` and `require` alike.
    const NOSSOS =
      /["'`][^"'`\n]*(?:PreviewAutomationBroker|(?:^|\/)(?:ServerBrowser\w*|DesktopBrowserChannel)|preview\/Manager)(?:\.ts)?["'`]/m;
    const PLAYWRIGHT = /["'`]playwright(?:-core)?(?:\/[^"'`\n]*)?["'`]/;
    for (const porta of [
      'import * as B from "../preview/ServerBrowser.ts"',
      'await import("../../preview/ServerBrowserPage.ts")',
      "require('./ServerBrowserContexts')",
    ])
      expect(porta).toMatch(NOSSOS);
    for (const porta of ['import("playwright-core")', 'from "playwright-core/lib/x"'])
      expect(porta).toMatch(PLAYWRIGHT);
    const fontes = NodeFS.readdirSync(raiz, { recursive: true, encoding: "utf8" })
      .map((nome) => nome.replaceAll("\\", "/"))
      .filter((nome) => /\.[cm]?[jt]sx?$/.test(nome) && !/\.test\.ts$/.test(nome))
      .map((nome) => [nome, NodeFS.readFileSync(NodePath.join(raiz, nome), "utf8")] as const);
    const comEste = (regra: RegExp) =>
      fontes
        .filter(([, texto]) => regra.test(texto))
        .map(([nome]) => nome)
        .sort();
    expect(comEste(NOSSOS).filter((nome) => !nome.startsWith("preview/"))).toEqual([
      "joca/cofre/navegador/guarda.ts",
      "joca/cofre/navegador/maos.ts",
      "joca/conteudo/mcp.ts",
      "joca/controlo/JocaControlo.ts",
      "mcp/McpHttpServer.ts",
      "mcp/PreviewAutomationBroker.ts",
      "mcp/toolkits/preview/handlers.ts",
      "mcp/toolkits/preview/tools.ts",
      "mcp/toolkits/previewControls/handlers.ts",
      "mcp/toolkits/previewControls/tools.ts",
      "orchestration-v2/ResourceCleanupService.ts",
      "server.ts",
      "ws.ts",
    ]);
    // Computer control only sends the Stop order through this channel, never a page or a login.
    const controlo = fontes.find(([nome]) => nome === "joca/controlo/JocaControlo.ts")?.[1] ?? "";
    expect(new Set(controlo.match(/\bdesktop\b(?!'s| )[.\w]*/g))).toEqual(
      new Set(["desktop.available", "desktop.control"]),
    );
    expect(comEste(PLAYWRIGHT)).toEqual([
      "joca/cofre/navegador/guarda.ts",
      "joca/cofre/navegador/limpeza.ts",
      "joca/cofre/navegador/maos.ts",
      "joca/cofre/navegador/preencherLogin.ts",
      "joca/cofre/navegador/testkit.ts",
      "joca/cofre/navegador/textos.ts",
      "preview/PdfDocumentNavigation.ts",
      "preview/ServerBrowser.ts",
      "preview/ServerBrowserContexts.ts",
      "preview/ServerBrowserPage.ts",
    ]);
  });
});
