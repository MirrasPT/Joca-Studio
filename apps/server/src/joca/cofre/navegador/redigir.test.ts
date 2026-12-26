// JOCA: COFRE-SRV
import { afterEach, describe, expect, it } from "vite-plus/test";

import { JOCA_SEGREDOS_TTL_MS } from "../tipos.ts";
import type { SemValores } from "./guarda.ts";
import { semValoresDaPagina } from "./leitura.ts";
import type { TipoDeSegredo } from "./formas.ts";
import { haSegredos, limparSegredos, redigir, registarSegredos, temSegredo } from "./redigir.ts";
import { COFRE_INTEIRO, PAGINAS_NORMAIS } from "./testkit.ts";

const NUMERO = "4242424242424242";
const TITULAR = "MARIA TESTE QUALQUER";
const CVC = "987";
const AGORA = 1_000_000;

afterEach(() => limparSegredos());

const semSegredos = (valor: unknown) => {
  const texto = JSON.stringify(valor);
  expect(texto).not.toContain("4242424242424242");
  expect(texto).not.toContain("4242 4242");
  expect(texto).not.toContain("4242-4242");
  expect(texto).not.toContain("MARIA TESTE");
  expect(texto).not.toMatch(/(?<!\d)987(?!\d)/);
};

describe("redigir", () => {
  it("sem segredos devolve a mesma referência, sem percorrer nada", () => {
    const resultado = { visibleText: `Cartão ${NUMERO}`, linhas: [NUMERO] };
    expect(haSegredos(AGORA)).toBe(false);
    expect(redigir(resultado, AGORA)).toBe(resultado);
  });

  it("com segredos mas nada a trocar também devolve a mesma referência", () => {
    registarSegredos([NUMERO, CVC, TITULAR], AGORA, undefined, true);
    const resultado = { url: "https://loja.test/obrigado", consoleEntries: [{ text: "ok" }] };
    expect(redigir(resultado, AGORA)).toBe(resultado);
  });

  it("limpa o número junto, com espaços, hífenes, pontos, JSON e URL; o CVC e o titular", () => {
    registarSegredos([NUMERO, CVC, TITULAR], AGORA, undefined, true);
    const snapshot = {
      url: `https://loja.test/pagar?card=4242%204242%204242%204242&cvc=${CVC}&name=MARIA+TESTE+QUALQUER`,
      title: "Checkout",
      visibleText: `Cartão 4242 4242 4242 4242 · 4242-4242-4242-4242 · 4242.4242.4242.4242 · ${TITULAR} · CVC ${CVC}`,
      consoleEntries: [
        { level: "log", text: `{"pan":"${NUMERO}","holder":"Maria Teste Qualquer"}` },
      ],
      networkEntries: [
        {
          url: "https://pay.test/v1?name=MARIA%20TESTE%20QUALQUER",
          body: JSON.stringify({ n: NUMERO }),
        },
      ],
      accessibilityTree: { nodes: [{ name: `•••• ${NUMERO.slice(-4)}`, value: NUMERO }] },
    };
    const limpo = redigir(snapshot, AGORA);
    semSegredos(limpo);
    expect(limpo.visibleText).toContain("[cofre]");
    // Os últimos 4 sozinhos e outros números ficam.
    expect(limpo.accessibilityTree.nodes[0]!.name).toBe("•••• 4242");
    expect(limpo.title).toBe("Checkout");
  });

  it("limpa resultados de evaluate e mensagens de erro (strings soltas)", () => {
    registarSegredos([NUMERO, CVC, TITULAR], AGORA, undefined, true);
    expect(redigir(`Error: card ${NUMERO} declined`, AGORA)).toBe("Error: card [cofre] declined");
    expect(redigir(["a", { deep: [`cvc=${CVC}`] }], AGORA)).toEqual([
      "a",
      { deep: ["cvc=[cofre]"] },
    ]);
  });

  it("o CVC só conta como número inteiro", () => {
    registarSegredos([NUMERO, CVC, TITULAR], AGORA, undefined, true);
    expect(redigir("pedido 19876 e 987", AGORA)).toBe("pedido 19876 e [cofre]");
  });

  it("não estraga os píxeis de uma captura", () => {
    registarSegredos([NUMERO, CVC, TITULAR], AGORA, undefined, true);
    const captura = {
      screenshot: { mimeType: "image/png", data: "aGVsbG8a987b", width: 2, height: 2 },
    };
    expect(redigir(captura, AGORA)).toBe(captura);
  });

  it("os segredos caducam ao fim de 24 h", () => {
    registarSegredos([NUMERO, CVC, TITULAR], AGORA, undefined, true);
    expect(haSegredos(AGORA + JOCA_SEGREDOS_TTL_MS - 1)).toBe(true);
    expect(redigir(NUMERO, AGORA + JOCA_SEGREDOS_TTL_MS - 1)).toBe("[cofre]");
    expect(haSegredos(AGORA + JOCA_SEGREDOS_TTL_MS)).toBe(false);
    expect(redigir(NUMERO, AGORA + JOCA_SEGREDOS_TTL_MS)).toBe(NUMERO);
  });
});

describe("números que a página formata", () => {
  it.each([
    ["299999990", "299 999 990"],
    ["482913", "482 913"],
    ["482913", "4\n8\n2\n9\n1\n3"],
    ["912345678", "+351 912-345-678"],
    ["912345678", "+351912345678"],
    ["7391", "7 3 9 1"],
  ])("%s como %j", (valor, naPagina) => {
    registarSegredos([valor], AGORA);
    const limpo = redigir({ visibleText: `antes ${naPagina} depois` }, AGORA).visibleText;
    expect(limpo).toMatch(/^antes (?:\+351 ?)?\[cofre\] depois$/);
  });

  it("não toca noutros números nem em palavras", () => {
    registarSegredos(["7391", "abc", "3"], AGORA);
    const texto = "Fatura 173915, 7 de 39, alfabcde, Encomendas: 3";
    expect(redigir(texto, AGORA)).toBe(texto);
  });
});

describe("semValoresDaPagina", () => {
  const ler = (
    accessibilityTree: string,
    visibleText = "",
    url = "https://banco.test/entrar",
    fechada: SemValores = { pixelsRequired: false },
  ) =>
    semValoresDaPagina(
      { accessibilityTree, visibleText, url, title: "", consoleEntries: [], networkEntries: [] },
      AGORA,
      fechada,
    );

  it("os campos saem sem valor e continuam a poder usar-se", () => {
    const arvore = [
      "- generic [ref=t3-1-e2]:",
      '  - textbox "Digito 1" [ref=t3-1-e3] [box=0,0,10,10]: "4"',
      '  - textbox "Digito 2" [active] [ref=t3-1-e4]: "8"',
      '  - textbox "Vazio" [ref=t3-1-e5]',
      '  - textbox "NIF" [ref=t3-1-e6]:',
      "    - /placeholder: Nove algarismos",
      "    - text: 299 999 990",
      "  - 'textbox \"Nome: completo\" [ref=t3-1-e7]': Maria Inventada",
      '  - combobox "Pais" [ref=t3-1-e8]:',
      '    - option "Portugal" [selected]',
      '    - option "Espanha"',
      '  - button "Entrar" [ref=t3-1-e9]',
    ].join("\n");
    expect(ler(arvore).accessibilityTree).toBe(
      [
        "- generic [ref=t3-1-e2]:",
        '  - textbox "Digito 1" [ref=t3-1-e3] [box=0,0,10,10]: "[cofre]"',
        '  - textbox "Digito 2" [active] [ref=t3-1-e4]: "[cofre]"',
        '  - textbox "Vazio" [ref=t3-1-e5]',
        '  - textbox "NIF" [ref=t3-1-e6]:',
        "    - /placeholder: Nove algarismos",
        '    - text: "[cofre]"',
        '  - \'textbox "Nome: completo" [ref=t3-1-e7]\': "[cofre]"',
        '  - combobox "Pais" [ref=t3-1-e8]:',
        '    - option "Portugal"',
        '    - option "Espanha"',
        '  - button "Entrar" [ref=t3-1-e9]',
      ].join("\n"),
    );
  });

  it("um código mostrado aos bocados fora dos campos, ou no endereço, também não se lê", () => {
    registarSegredos(["482913"], AGORA);
    const lida = ler(
      [
        '- generic [ref=e2]: "4"',
        "- generic [ref=e3]: 829",
        '- heading "Passo 2 de 3" [level=1]',
      ].join("\n"),
      "4\n829\nPasso 2 de 3",
      "https://banco.test/entrar?c1=4&c2=8",
    );
    expect(lida.accessibilityTree).toBe(
      [
        '- generic [ref=e2]: "[cofre]"',
        '- generic [ref=e3]: "[cofre]"',
        '- heading "Passo 2 de 3" [level=1]',
      ].join("\n"),
    );
    expect(lida.visibleText).toBe("[cofre]\n[cofre]\nPasso 2 de 3");
    expect(lida.url).toBe("https://banco.test/");
  });

  it("um algarismo sozinho lê-se; os que vêm em série não", () => {
    registarSegredos(["482913", "3"], AGORA);
    const lida = ler(
      [
        "- term: Encomendas",
        '- definition: "3"',
        "- paragraph: Total",
        '- text: "8"',
        '- text: "2"',
      ].join("\n"),
      "Encomendas\n3\nTotal\n4\n\n8\n2",
    );
    expect(lida.visibleText).toBe("Encomendas\n3\nTotal\n[cofre]\n\n[cofre]\n[cofre]");
    expect(lida.accessibilityTree).toBe(
      [
        "- term: Encomendas",
        '- definition: "3"',
        "- paragraph: Total",
        '- text: "[cofre]"',
        '- text: "[cofre]"',
      ].join("\n"),
    );
  });

  it("fechado antes de um reinício, já não se sabe o que tapar: só fica como usar a página", () => {
    const lida = ler(
      '- heading "Ola Maria" [level=1]\n- button "Sair" [ref=e2]\n- paragraph: 299 999 990',
      "299 999 990",
      undefined,
      { pixelsRequired: false, semTexto: true },
    );
    expect(lida.visibleText).toBe("[cofre]");
    expect(lida.accessibilityTree).toBe(
      '- heading "[cofre]" [level=1]\n- button "Sair" [ref=e2]\n- paragraph: "[cofre]"',
    );
  });
});

describe("o mesmo dado com outro formato", () => {
  const MORADA = "Rua das Flores 12, 2.º Dto, 4700-123 Braga";
  it.each<
    readonly [
      tipo: TipoDeSegredo,
      valor: string,
      mostram: ReadonlyArray<string>,
      nao: ReadonlyArray<string>,
    ]
  >([
    [
      "phone",
      "+351 912 345 678",
      [
        "912 345 678",
        "912-345-678",
        "00351 912345678",
        "(+351) 912.345.678",
        "+351912345678",
        "912·345·678",
        "912–345–678",
        "912‑345‑678",
      ],
      ["912 345 687", "+351 253 000 000"],
    ],
    ["phone", "912345678", ["+351 912 345 678", "00351912345678"], ["912 345 67"]],
    ["phone", "+1 212 555 0123", ["(212) 555-0123"], ["(212) 555-0124"]],
    ["phone", "07911 123456", ["+44 7911 123456"], ["+44 7911 123457"]],
    [
      "nif",
      "PT245678901",
      ["245 678 901", "PT 245678901", "PT245.678.901", "245·678·901"],
      ["PT", "245 678"],
    ],
    ["nif", "ES12345678Z", ["12345678Z", "12.345.678-Z", "ES 12345678 Z"], ["12345678Y", "ES"]],
    ["nif", "12345678Z", ["ES12345678Z", "12.345.678-Z"], ["12345679Z"]],
    [
      "name",
      "João Gonçalves",
      ["JOAO GONCALVES", "Joao Gonçalves", "João\nGonçalves", "Joa\u0303o Gonc\u0327alves"],
      ["João", "Gonçalves", "João Gonçalo"],
    ],
    ["name", "Joao Goncalves", ["João Gonçalves"], ["Joana Goncalves"]],
    [
      "address",
      MORADA,
      [
        "Rua das Flores 12",
        "RUA DAS FLORES, 12",
        "Rua das Flores, n.º 12",
        "Rua das Flores\n12",
        "4700 123",
      ],
      ["Rua das Flores", "Braga", "2.º Dto", "Rua das Flores 125", "Rua das Flores 1", "4700"],
    ],
    [
      "address",
      "Rua das Flores 12 2.º Dto",
      ["Rua das Flores 12", "R. das Flores 12", "RUA DAS FLORES, 12\n2.º DTO"],
      ["Rua das Flores", "2.º Dto", "Rua das Flores 125"],
    ],
    ["address", "Rua das Flores 12 - 2.º Dto", ["Rua das Flores 12"], ["Rua das Flores 1"]],
    ["address", "Rua das Flores 12-A", ["Rua das Flores, 12A", "Rua das Flores 12 A"], []],
    ["address", "Rua das Flores 12 R/C", ["Rua das Flores 12"], ["Rua das Flores"]],
    [
      "address",
      "Avenida São João 100, Porto",
      ["AVENIDA SAO JOAO 100", "Av. São João 100", "Av São João, 100"],
      ["Avenida São João", "Porto"],
    ],
    [
      "address",
      "Av. 24 de Julho 100 3.º",
      ["Avenida 24 de Julho 100"],
      ["Av. 24 de Julho", "Avenida 24"],
    ],
    ["address", "Rua das Flores, 12\nBraga", ["Rua das Flores 12"], ["Rua das Flores, Braga"]],
    ["address", "12 Baker Street, London", ["12 Baker Street"], ["Baker Street", "London"]],
    ["address", "Avenida 24 de Julho, 100, Lisboa", ["Avenida 24 de Julho 100"], ["24 de Julho"]],
    [
      "expiry",
      "12/2028",
      ["12/28", "12 / 2028", "2028-12", "dezembro de 2028", "Dec 2028", "dez/28"],
      ["12", "2028", "31/12/2028", "12/28/2026", "28 dez"],
    ],
    // From a machine that does not say which field it is.
    ["personal", "+351 912 345 678", ["912 345 678"], []],
    ["personal", "PT245678901", ["245 678 901"], []],
    ["personal", "Rua das Flores 12, Braga", ["Rua das Flores 12"], ["Braga"]],
  ])("%s %s", (tipo, valor, mostram, nao) => {
    registarSegredos([{ valor, tipo }], AGORA);
    const mostra = (texto: string) => temSegredo(`Dados: ${texto} fim`, AGORA);
    expect([valor, ...mostram].filter((texto) => !mostra(texto))).toEqual([]);
    expect(nao.filter(mostra)).toEqual([]);
    expect(mostram.map((texto) => redigir(texto, AGORA)).join()).toContain("[cofre]");
  });

  it("um site conta como o de onde se escreveu mesmo que outro também tenha o dado", () => {
    const noSite = (qual: string) => (site: string) => site === `*.${qual}`;
    registarSegredos(["1234"], AGORA, undefined, false, ["https://um.test"]);
    expect(temSegredo("1 2 3 4", AGORA, noSite("dois.test"))).toBe(false);
    registarSegredos(["1234"], AGORA, undefined, false, ["https://www.dois.test"]);
    expect(temSegredo("1 2 3 4", AGORA, noSite("um.test"))).toBe(true);
    expect(temSegredo("1 2 3 4", AGORA, noSite("dois.test"))).toBe(true);
  });
});

describe("com um cofre inteiro vivo, noutro site", () => {
  const FORA = () => false;
  const textosDe = (pedacos: ReadonlyArray<string>) => [
    { junto: pedacos.join("") },
    pedacos.join("\n"),
  ];
  const mostra = (pedacos: ReadonlyArray<string>, noSite?: () => boolean) =>
    textosDe(pedacos).some((texto) => temSegredo(texto, AGORA, noSite));
  const registar = () =>
    registarSegredos(COFRE_INTEIRO, AGORA, undefined, true, ["https://exemplo.test"]);

  it("nenhuma página normal fecha", () => {
    registar();
    const paginas = Object.entries(PAGINAS_NORMAIS);
    expect(paginas).toHaveLength(40);
    expect(paginas.flatMap(([nome, pedacos]) => (mostra(pedacos, FORA) ? [nome] : []))).toEqual([]);
  });

  it("o texto que o agente lê segue a regra das imagens: preços, datas e contagens ficam", () => {
    registar();
    for (const [nome, pedacos] of Object.entries(PAGINAS_NORMAIS)) {
      const texto = pedacos.join("\n");
      expect([nome, redigir(texto, AGORA, FORA)]).toEqual([nome, texto]);
    }
    expect(redigir("PIN: 1234. Total 1.234,00 € a 23/12/2026", AGORA, FORA)).toBe(
      "PIN: [cofre]. Total 1.234,00 € a 23/12/2026",
    );
    expect(redigir("1 2 3 4", AGORA, () => true)).toBe("[cofre]");
    // Read from nobody knows where.
    expect(redigir("1 2 3 4", AGORA)).toBe("[cofre]");
  });

  it("uma que mostre mesmo um dado fecha, e no site onde se escreveu tudo como antes", () => {
    registar();
    for (const texto of ["PIN: 1234.", "Código 482 913", "482913", "912 345 678", "245 678 901"])
      expect([texto, mostra([texto], FORA)]).toEqual([texto, true]);
    for (const pedacos of [["1", "2", "3", "4"], ["1.234 €"], ["2026"], ["737"]]) {
      expect([pedacos, mostra(pedacos, FORA)]).toEqual([pedacos, false]);
      expect([pedacos, mostra(pedacos, () => true)]).toEqual([pedacos, true]);
    }
  });
});
