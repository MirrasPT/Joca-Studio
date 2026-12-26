// oxlint-disable effecttsgo/global-timers -- Playwright corre fora do runtime do Effect.
// Joca Studio — COFRE-SRV: as «mãos» do cofre. `preparar` lê a página do checkout (documento,
// origens dos campos e do botão) quando o JOCA pede; `entrar` escreve o cartão e carrega no botão
// depois de o dono aprovar, com a aba selada. Nada daqui chega ao modelo: os motivos de `entrar`
// vão para a mensagem ao fio (pt-PT) e os erros de `preparar` para o `reason` do joca_pay (inglês).
// As refs resolvem-se como as ferramentas do agente (`targetLocator`) e os elementos ficam presos
// até à entrada: uma snapshot nova do agente invalida as refs, não os elementos.
import type { CDPSession, ElementHandle, Page } from "playwright-core";

import { targetLocator } from "../../../preview/ServerBrowserPage.ts";
import type {
  CampoDoCheckout,
  MaosDoCofre,
  PreparacaoDoCheckout,
  ResultadoDaEntrada,
} from "../tipos.ts";
import { JOCA_SEGREDOS_TTL_MS } from "../tipos.ts";
import type { ItemParaPreencher } from "../itens.ts";
import {
  abrirAba,
  confirmarSite,
  porqueNaoEscreve,
  prepararSite,
  selarAba,
  selarDocumento,
  selarOrigens,
  siteLimpo,
  siteTeimoso,
} from "./guarda.ts";
import { registarSegredos } from "./redigir.ts";

export interface AbaDoCofre {
  readonly chave: string;
  readonly page: Page;
  readonly cdp: CDPSession;
  gravando(): boolean;
  /** Clears what an agent's script may have left on these sites and opens the page again. */
  limpar(origens: ReadonlyArray<string>): Promise<void>;
  /** Whether these sites, once cleaned, have a worker their clean page did not start. */
  trabalhadorNovo(origens: ReadonlyArray<string>): Promise<boolean>;
  sistema<A>(run: () => Promise<A>): Promise<A>;
}

type NomeDoCampo = keyof PreparacaoDoCheckout["campos"];
type Cartao = Parameters<MaosDoCofre["entrar"]>[0]["cartao"];

const ORDEM: ReadonlyArray<NomeDoCampo> = [
  "number",
  "expiry",
  "expiryMonth",
  "expiryYear",
  "cvc",
  "holder",
];
const PRAZO_ELEMENTO_MS = 5_000;
const PRAZO_BOTAO_MS = 30_000;
const PASSO_BOTAO_MS = 100;

const MUDOU = "a página mudou desde o pedido; nada foi escrito";
const SITE_TEIMOSO =
  "este site abre sozinho um trabalhador em segundo plano que a app não consegue confirmar; preenche tu o cartão na página. Nada foi escrito";
const COM_SCRIPTS =
  "o assistente correu scripts neste site; é preciso recarregar a página. Nada foi escrito";

export const loaderIdDe = async (cdp: Pick<CDPSession, "send">): Promise<string | null> => {
  try {
    const { frameTree } = await cdp.send("Page.getFrameTree");
    return frameTree.frame.loaderId;
  } catch {
    return null;
  }
};

const origemDe = (url: string): string => {
  try {
    return new URL(url).origin;
  } catch {
    return "null";
  }
};

/** Só https; `http://localhost` e `http://127.0.0.1` ficam para as páginas de teste. */
const origemPermitida = (origin: string): boolean =>
  origin.startsWith("https://") || /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/.test(origin);

/** Um erro de `preparar` cuja mensagem pode ir para o agente (não cita a página). */
class Recusa {
  readonly message: string;
  constructor(message: string) {
    this.message = message;
  }
}

const naoEntrou = (motivo: string): ResultadoDaEntrada => ({ _tag: "NaoEntrou", motivo });
const incerto = (motivo: string): ResultadoDaEntrada => ({ _tag: "Incerto", motivo });

const dois = (valor: number) => String(valor).padStart(2, "0");

/** O texto a escrever, por ordem de preferência (um `<select>` fica com o primeiro que existir). */
const valoresPara = (nome: NomeDoCampo, campo: CampoDoCheckout, cartao: Cartao) => {
  const mes = dois(cartao.expMonth);
  const ano = String(cartao.expYear);
  const anoCurto = dois(cartao.expYear % 100);
  switch (nome) {
    case "number":
      return [cartao.number];
    case "expiry":
      switch (campo.format) {
        case "MM / YY":
          return [`${mes} / ${anoCurto}`];
        case "MMYY":
          return [`${mes}${anoCurto}`];
        case "MM/YYYY":
          return [`${mes}/${ano}`];
        case "MM-YY":
          return [`${mes}-${anoCurto}`];
        default:
          return [`${mes}/${anoCurto}`];
      }
    case "expiryMonth":
      return [mes, String(cartao.expMonth)];
    case "expiryYear":
      return [ano, anoCurto];
    case "cvc":
      return [cartao.cvc];
    case "holder":
      return [cartao.holder];
  }
};

interface Elemento {
  readonly tagName: string;
  readonly maxLength?: number;
  readonly isConnected: boolean;
  readonly options?: ArrayLike<{ readonly value: string; readonly label: string }>;
  readonly textContent: string | null;
  readonly value?: unknown;
  getAttribute(name: string): string | null;
}

const escrever = async (handle: ElementHandle, candidatos: ReadonlyArray<string>) => {
  const forma = await handle.evaluate((node) => {
    const elemento = node as unknown as Elemento;
    return elemento.tagName === "SELECT"
      ? {
          opcoes: Array.from(elemento.options ?? [], ({ value, label }) => ({
            value,
            label: label.trim(),
          })),
          max: -1,
        }
      : { opcoes: null, max: typeof elemento.maxLength === "number" ? elemento.maxLength : -1 };
  });
  if (forma.opcoes !== null) {
    const opcoes = forma.opcoes;
    const escolhida = candidatos
      .map((candidato) =>
        opcoes.find((opcao) => opcao.value === candidato || opcao.label === candidato),
      )
      .find((opcao) => opcao !== undefined);
    if (!escolhida) throw new Error("no matching option");
    await handle.selectOption(escolhida.value, { timeout: PRAZO_ELEMENTO_MS });
    return;
  }
  const valor =
    candidatos.find((candidato) => forma.max <= 0 || candidato.length <= forma.max) ??
    candidatos[0]!;
  await handle.fill(valor, { timeout: PRAZO_ELEMENTO_MS });
};

const nomeDoBotao = (handle: ElementHandle) =>
  handle.evaluate((node) => {
    const elemento = node as unknown as Elemento;
    const texto =
      elemento.getAttribute("aria-label") ??
      elemento.textContent ??
      (typeof elemento.value === "string" ? elemento.value : "");
    return texto.trim().replace(/\s+/g, " ").slice(0, 80);
  });

const origemDoElemento = async (handle: ElementHandle) => {
  const frame = await handle.ownerFrame();
  return frame ? origemDe(frame.url()) : "null";
};

const ligado = (handle: ElementHandle) =>
  handle.evaluate((node) => (node as unknown as Elemento).isConnected);

const porqueNaoPreencheu = (item: Extract<ItemParaPreencher, { readonly ok: false }>): string => {
  switch (item.reason) {
    case "unavailable":
      return "The vault is not available right now. Ask the user to fill this in.";
    case "noItem":
      return "The user has nothing saved for this. Ask them to fill it in.";
    case "siteNotAllowed":
      return "The user did not allow this item on this site. They can add the site in Settings, Vault.";
    case "ambiguous": {
      const nomes = item.labels ?? [];
      // As `escolherItem` compares them.
      const iguais = (nome: string) =>
        nomes.filter((outro) => outro.toLowerCase() === nome.toLowerCase());
      const outros = nomes.filter((nome) => iguais(nome).length === 1);
      const repetidos = nomes.filter(
        (nome, indice) => iguais(nome).length > 1 && nomes.indexOf(iguais(nome)[0]!) === indice,
      );
      // Passing a name that two items share would come back here for ever.
      return [
        "Several items fit this site.",
        ...(outros.length > 0 ? [`Pass \`item\`: ${outros.join(", ")}.`] : []),
        ...(repetidos.length > 0
          ? [
              `More than one is called ${repetidos.join(", ")}: ask the user to rename one in Settings, Vault.`,
            ]
          : []),
      ].join(" ");
    }
    case "noField":
      return "One of the fields you asked for is not saved, or `value` is missing on a field.";
  }
};

interface Preparada {
  readonly documento: string;
  readonly alcas: ReadonlyMap<string, ElementHandle>;
}

const largar = (preparada: Preparada | undefined) => {
  for (const handle of preparada?.alcas.values() ?? []) void handle.dispose().catch(() => {});
};

export const fazerMaos = (acesso: {
  readonly aba: (threadId: string, tabId: string) => AbaDoCofre | undefined;
  /** Para testes: o relógio e a espera entre leituras do botão. */
  readonly agora?: () => number;
  readonly esperar?: (ms: number) => Promise<void>;
}): MaosDoCofre => {
  const agora = acesso.agora ?? Date.now;
  const esperar =
    acesso.esperar ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  // Os elementos do último pedido de cada aba, presos até à entrada (ou ao pedido seguinte).
  const preparadas = new Map<string, Preparada>();
  const emCurso = new Set<string>();

  const preparar: MaosDoCofre["preparar"] = async ({ threadId, tabId, fields, submit }) => {
    const aba = acesso.aba(threadId, tabId);
    if (!aba) return { erro: "The tab is not open. Call preview_open and preview_snapshot first." };
    if (aba.gravando()) return { erro: "Stop the recording on this tab before paying." };
    const documento = await loaderIdDe(aba.cdp);
    if (documento === null) return { erro: "Couldn't read the page. Take a snapshot and retry." };
    const pageOrigin = origemDe(aba.page.url());
    if (!origemPermitida(pageOrigin)) return { erro: "The checkout page is not https." };
    const alcas = new Map<string, ElementHandle>();
    const campo = async (ref: string, format?: string): Promise<CampoDoCheckout> => {
      const handle =
        alcas.get(ref) ??
        (await targetLocator(aba.page, { locator: ref })!.elementHandle({
          timeout: PRAZO_ELEMENTO_MS,
        }));
      alcas.set(ref, handle);
      const origin = await origemDoElemento(handle);
      if (!origemPermitida(origin)) throw new Recusa("A card field is not on an https page.");
      return { selector: ref, origin, ...(format === undefined ? {} : { format }) };
    };
    try {
      const pedidos = fields;
      const campos: PreparacaoDoCheckout["campos"] = {
        number: await campo(pedidos.number),
        ...(pedidos.expiry
          ? { expiry: await campo(pedidos.expiry.ref, pedidos.expiry.format) }
          : {}),
        ...(pedidos.expiryMonth ? { expiryMonth: await campo(pedidos.expiryMonth) } : {}),
        ...(pedidos.expiryYear ? { expiryYear: await campo(pedidos.expiryYear) } : {}),
        ...(pedidos.cvc ? { cvc: await campo(pedidos.cvc) } : {}),
        ...(pedidos.holder ? { holder: await campo(pedidos.holder) } : {}),
      };
      const botao = await campo(submit);
      const nome = await nomeDoBotao(alcas.get(submit)!);
      if ((await loaderIdDe(aba.cdp)) !== documento)
        throw new Recusa("The page changed. Take a fresh snapshot and retry.");
      const recusa = await aba.sistema(() =>
        prepararSite(
          aba.chave,
          [pageOrigin, ...Object.values(campos).map(({ origin }) => origin)],
          aba.limpar,
        ),
      );
      if (recusa !== null) throw new Recusa(recusa);
      largar(preparadas.get(aba.chave));
      preparadas.set(aba.chave, { documento, alcas });
      return { pageOrigin, documento, campos, submit: { ...botao, nome } };
    } catch (cause) {
      largar({ documento, alcas });
      return {
        erro:
          cause instanceof Recusa
            ? cause.message
            : "A card field or the pay button wasn't found. Take a fresh snapshot and pass its refs.",
      };
    }
  };

  const entrar: MaosDoCofre["entrar"] = async ({ threadId, tabId, preparacao, cartao }) => {
    const aba = acesso.aba(threadId, tabId);
    if (!aba) return naoEntrou("a aba foi fechada; nada foi escrito");
    if (aba.gravando()) return naoEntrou("a aba está a gravar; nada foi escrito");
    if (emCurso.has(aba.chave)) return naoEntrou("já há um cartão a ser escrito nesta aba");
    // Antes de qualquer escrita: o que o agente ler a seguir já sai limpo.
    registarSegredos(
      [
        cartao.number,
        { valor: cartao.cvc, tipo: "cvc" },
        cartao.holder,
        { valor: `${dois(cartao.expMonth)}/${cartao.expYear}`, tipo: "expiry" },
      ],
      agora(),
      undefined,
      true,
      [
        preparacao.pageOrigin,
        ...Object.values(preparacao.campos).map((campo: CampoDoCheckout) => campo.origin),
      ],
    );
    emCurso.add(aba.chave);
    selarAba(aba.chave);
    const guardada = preparadas.get(aba.chave);
    preparadas.delete(aba.chave);
    let comecou = false;
    try {
      return await aba.sistema(async () => {
        if (guardada?.documento !== preparacao.documento) return naoEntrou(MUDOU);
        if (
          (await loaderIdDe(aba.cdp)) !== preparacao.documento ||
          origemDe(aba.page.url()) !== preparacao.pageOrigin
        )
          return naoEntrou(MUDOU);
        const alvos: Array<{ readonly handle: ElementHandle; readonly valores: Array<string> }> =
          [];
        for (const nome of ORDEM) {
          const campo = preparacao.campos[nome];
          if (campo === undefined) continue;
          const handle = guardada.alcas.get(campo.selector);
          if (
            !handle ||
            !(await ligado(handle)) ||
            (await origemDoElemento(handle)) !== campo.origin
          )
            return naoEntrou(MUDOU);
          alvos.push({ handle, valores: valoresPara(nome, campo, cartao) });
        }
        const botao = guardada.alcas.get(preparacao.submit.selector);
        if (
          !botao ||
          !(await ligado(botao)) ||
          (await origemDoElemento(botao)) !== preparacao.submit.origin
        )
          return naoEntrou(MUDOU);
        const origens = [
          preparacao.pageOrigin,
          ...ORDEM.flatMap((nome) => preparacao.campos[nome]?.origin ?? []),
        ];
        await confirmarSite(aba.chave, origens, aba.trabalhadorNovo);
        if (!siteLimpo(aba.chave, origens))
          return naoEntrou(siteTeimoso(aba.chave, origens) ? SITE_TEIMOSO : COM_SCRIPTS);
        // Before it is written: another tab of the site could be reading.
        selarOrigens(aba.chave, origens, agora() + JOCA_SEGREDOS_TTL_MS);
        selarDocumento(aba.chave, preparacao.documento);
        comecou = true;
        for (const alvo of alvos) await escrever(alvo.handle, alvo.valores);
        const inicio = agora();
        let ativo = await botao.isEnabled();
        while (!ativo && agora() - inicio < PRAZO_BOTAO_MS) {
          await esperar(PASSO_BOTAO_MS);
          ativo = await botao.isEnabled();
        }
        if (!ativo) {
          // Sem forçar o botão: o cartão sai da página e o pagamento não é feito.
          for (const alvo of alvos)
            await alvo.handle.fill("", { timeout: PRAZO_ELEMENTO_MS }).catch(() => {});
          return naoEntrou(
            "o botão de pagar ficou inativo durante 30 s; os campos do cartão foram limpos",
          );
        }
        if ((await loaderIdDe(aba.cdp)) !== preparacao.documento)
          return incerto("a página mudou enquanto o cartão era escrito");
        await botao.click({ timeout: PRAZO_ELEMENTO_MS });
        return { _tag: "Submetido" } as const;
      });
    } catch {
      // Nunca a causa: um erro do Playwright pode citar o que estava a escrever.
      return comecou
        ? incerto("a escrita do cartão parou a meio")
        : naoEntrou("não foi possível preparar a página; nada foi escrito");
    } finally {
      abrirAba(aba.chave);
      emCurso.delete(aba.chave);
      largar(guardada);
    }
  };

  const preencherItem: MaosDoCofre["preencherItem"] = async (input) => {
    const aba = acesso.aba(input.threadId, input.tabId);
    if (!aba) return { erro: "The tab is not open. Call preview_open and preview_snapshot first." };
    if (aba.gravando()) return { erro: "Stop the recording on this tab first." };
    if (emCurso.has(aba.chave)) return { erro: "Saved data is already being entered in this tab." };
    const documento = await loaderIdDe(aba.cdp);
    const origin = origemDe(aba.page.url());
    if (documento === null || !origemPermitida(origin)) return { erro: "The page is not https." };
    emCurso.add(aba.chave);
    selarAba(aba.chave);
    const alcas: Array<ElementHandle> = [];
    let comecou = false;
    try {
      return await aba.sistema(async () => {
        const recusa = await prepararSite(aba.chave, [origin], aba.limpar);
        if (recusa !== null) throw new Recusa(recusa);
        for (const ref of input.refs) {
          const handle = await targetLocator(aba.page, { locator: ref })!
            .elementHandle({ timeout: PRAZO_ELEMENTO_MS })
            .catch(() => null);
          if (handle === null)
            throw new Recusa("A field wasn't found. Take a fresh snapshot and pass its refs.");
          alcas.push(handle);
          if ((await origemDoElemento(handle)) !== origin)
            throw new Recusa("A field belongs to another site inside this page.");
        }
        const item = await input.valores(origin);
        if (!item.ok) throw new Recusa(porqueNaoPreencheu(item));
        // A code asked in one box per digit.
        const valores =
          item.valores.length === 1 && alcas.length > 1 && item.valores[0]!.length === alcas.length
            ? [...item.valores[0]!]
            : item.valores;
        if (valores.length !== alcas.length)
          throw new Recusa("Pass one field for this item, or one box per digit of the code.");
        registarSegredos(
          item.segredos.map((valor, i) => ({
            valor,
            tipo: item.campos?.[i] ?? (item.pessoal ? "personal" : undefined),
          })),
          agora(),
          input.validoMs,
          false,
          [origin],
        );
        await confirmarSite(aba.chave, [origin], aba.trabalhadorNovo);
        // Again after the vault answered, which may take a trip to another machine.
        if (
          (await loaderIdDe(aba.cdp)) !== documento ||
          origemDe(aba.page.url()) !== origin ||
          !(await Promise.all(alcas.map(ligado))).every(Boolean)
        )
          throw new Recusa("The page changed. Take a fresh snapshot and retry.");
        if (!siteLimpo(aba.chave, [origin]))
          throw new Recusa(porqueNaoEscreve(aba.chave, [origin]));
        // Before it is written: another tab of the site could be reading.
        const ate = agora() + input.validoMs;
        selarOrigens(aba.chave, [origin], ate, item.pessoal ? "endereco" : "dominio");
        selarDocumento(aba.chave, documento, ate);
        comecou = true;
        for (const [indice, handle] of alcas.entries()) await escrever(handle, [valores[indice]!]);
        return { ok: true, label: item.label, origin } as const;
      });
    } catch (cause) {
      if (cause instanceof Recusa) return { erro: cause.message };
      for (const handle of comecou ? alcas : [])
        await handle.fill("", { timeout: PRAZO_ELEMENTO_MS }).catch(() => {});
      return { erro: "The page did not take the data; the fields were cleared." };
    } finally {
      abrirAba(aba.chave);
      emCurso.delete(aba.chave);
      for (const handle of alcas) void handle.dispose().catch(() => {});
    }
  };

  return { preparar, entrar, preencherItem };
};
