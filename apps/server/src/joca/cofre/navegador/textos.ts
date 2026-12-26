// oxlint-disable effecttsgo/global-timers -- Playwright corre fora do runtime do Effect.
// Joca Studio — COFRE-SRV: o texto que uma página tem neste momento, molduras incluídas, para saber se mostra um
// valor do cofre (`guarda.ts`), e se é um documento que não se consegue ler. Lê-se por fora da página: um script
// dela, ou do agente, não o pode falsear.
import type { CDPSession, Frame, Page } from "playwright-core";

import type { TextoDaPagina } from "./redigir.ts";

const PRAZO_MS = 5_000;
/** What a page shows, or says to a screen reader, without it being text. */
const ATRIBUTOS = /^(?:href|value|placeholder|title|alt|label|aria-.+)$/;
const SEM_TEXTO = new Set(["SCRIPT", "STYLE"]);
/** Longer than any gap allowed between the digits of one number. */
const LONGE = "\n".repeat(8);

const doDocumento = async (
  cdp: Pick<CDPSession, "send">,
): Promise<ReadonlyArray<TextoDaPagina>> => {
  const { documents, strings } = await cdp.send("DOMSnapshot.captureSnapshot", {
    computedStyles: [],
  });
  const texto = (indice: number | undefined) =>
    indice === undefined || indice < 0 ? "" : (strings[indice] ?? "");
  return documents.flatMap(({ documentURL, title, nodes, layout }) => {
    const nomes = nodes.nodeName ?? [];
    const escrito = new Map<number, string>();
    for (const campo of [nodes.inputValue, nodes.textValue])
      campo?.index.forEach((no, i) => escrito.set(no, texto(campo.value[i])));
    const pedacos: Array<string> = [];
    const atributos = [texto(documentURL), texto(title)];
    for (const no of nomes.keys()) {
      const pares = nodes.attributes?.[no] ?? [];
      const lidos: Array<string> = [];
      let pontos = false;
      for (let i = 0; i < pares.length; i += 2) {
        const atributo = texto(pares[i]);
        if (ATRIBUTOS.test(atributo)) lidos.push(texto(pares[i + 1]));
        else pontos ||= atributo === "type" && texto(pares[i + 1]).toLowerCase() === "password";
      }
      // Dots on the page, and the text the agent reads has dots there too.
      if (pontos) continue;
      atributos.push(...lidos);
      const pai = nodes.parentIndex?.[no] ?? -1;
      const valor =
        escrito.get(no) ??
        (nodes.nodeType?.[no] === 3 && !SEM_TEXTO.has(texto(nomes[pai]))
          ? texto(nodes.nodeValue?.[no])
          : "");
      if (valor !== "") pedacos.push(valor);
    }
    return [
      // A value split between elements: letters go on with nothing between them, digits with a space.
      { junto: pedacos.join("").replace(/\s+/g, " ") },
      pedacos.flatMap((pedaco) => pedaco.trim() || []).join("\n"),
      // Also what only the style sheet writes.
      layout.text.map(texto).join("\n"),
      atributos.join(LONGE),
    ];
  });
};

interface AbaLida {
  readonly page: Page;
  readonly cdp: Pick<CDPSession, "send">;
}

/** The desktop never gives a frame a session of its own. */
const semSessaoPropria = (cause: unknown) =>
  String(cause).includes("Only this preview tab's page can be attached");

const daMoldura = async <A>(
  page: Page,
  moldura: Frame,
  ler: (cdp: Pick<CDPSession, "send">) => Promise<ReadonlyArray<A>>,
  semSessao: (moldura: Frame) => Promise<ReadonlyArray<A>>,
): Promise<ReadonlyArray<A>> => {
  let sessao: CDPSession;
  try {
    sessao = await page.context().newCDPSession(moldura);
  } catch (cause) {
    // Part of a session already read, or a frame that has to be asked.
    return semSessaoPropria(cause) ? semSessao(moldura) : [];
  }
  try {
    return await ler(sessao);
  } finally {
    void sessao.detach().catch(() => {});
  }
};

const dentroDoPrazo = async <A>(ler: Promise<A>): Promise<A> => {
  let relogio: ReturnType<typeof setTimeout> | undefined;
  const esgotado = new Promise<never>((_, reject) => {
    relogio = setTimeout(() => reject(new Error("The page took too long.")), PRAZO_MS);
  });
  try {
    return await Promise.race([ler, esgotado]);
  } finally {
    clearTimeout(relogio);
  }
};

const molduras = (page: Page) => page.frames().filter((moldura) => moldura !== page.mainFrame());

/** Rejects when the page, or a frame still in it, does not answer. */
const deTodasAsMolduras = async <A>(
  { page, cdp }: AbaLida,
  lerSessao: (cdp: Pick<CDPSession, "send">) => Promise<ReadonlyArray<A>>,
  semSessao: (moldura: Frame) => Promise<ReadonlyArray<A>>,
): Promise<ReadonlyArray<A>> =>
  (
    await dentroDoPrazo(
      Promise.all([
        lerSessao(cdp),
        ...molduras(page).map((moldura) =>
          daMoldura(page, moldura, lerSessao, semSessao).catch((cause: unknown) => {
            if (moldura.isDetached()) return [];
            throw cause;
          }),
        ),
      ]),
    )
  ).flat();

export const textosDaPagina = (aba: AbaLida): Promise<ReadonlyArray<TextoDaPagina>> =>
  deTodasAsMolduras(aba, doDocumento, (moldura) => {
    const raiz = moldura.locator(":root");
    return Promise.all([
      raiz.ariaSnapshot({ timeout: PRAZO_MS }),
      raiz.innerText({ timeout: PRAZO_MS }),
    ]);
  });

/** What `textosDaPagina` reads. A PDF, a picture or a video opened by itself shows what it does not find. */
const LEGIVEL = /^$|^text\/|^application\/(?:json|xml|(?:x-)?javascript)$|\+(?:xml|json)$/i;

interface ArvoreDeMolduras {
  readonly frame: { readonly id: string; readonly mimeType: string; readonly url: string };
  readonly childFrames?: ReadonlyArray<ArvoreDeMolduras>;
}
const documentosDe = ({
  frame,
  childFrames = [],
}: ArvoreDeMolduras): ReadonlyArray<ArvoreDeMolduras["frame"]> => [
  frame,
  ...childFrames.flatMap(documentosDe),
];

/** Smaller than this, border included, a frame shows nothing anyone reads: sites count visits with them. */
const PIXEIS_LEGIVEIS = 8;
const semTamanho = async (moldura: Frame): Promise<boolean> => {
  const elemento = await moldura.frameElement();
  try {
    const caixa = await elemento.boundingBox();
    // None at all: it is not drawn.
    return caixa === null || caixa.width < PIXEIS_LEGIVEIS || caixa.height < PIXEIS_LEGIVEIS;
  } finally {
    void elemento.dispose().catch(() => {});
  }
};

/** Whether the page, or a frame in it, is a document whose text cannot be read. */
export const temDocumentoIlegivel = async (aba: AbaLida): Promise<boolean> => {
  const lidos = await deTodasAsMolduras(
    aba,
    async (cdp) => documentosDe((await cdp.send("Page.getFrameTree")).frameTree),
    async (moldura) => [
      { url: moldura.url(), mimeType: await moldura.evaluate<string>("document.contentType") },
    ],
  );
  const ilegiveis = lidos.filter(({ mimeType }) => !LEGIVEL.test(mimeType));
  if (ilegiveis.length === 0) return false;
  const semFragmento = (url: string) => url.replace(/#.*$/s, "");
  const principal = semFragmento(aba.page.mainFrame().url());
  const pequenas = await dentroDoPrazo(
    Promise.all(
      ilegiveis.map(async ({ url }) => {
        const iguais = molduras(aba.page).filter(
          (moldura) => semFragmento(moldura.url()) === semFragmento(url),
        );
        // One it does not find by its address, or that does not say its size, counts as in sight.
        if (iguais.length === 0 || semFragmento(url) === principal) return false;
        const tamanhos = await Promise.all(iguais.map((uma) => semTamanho(uma).catch(() => false)));
        return tamanhos.every(Boolean);
      }),
    ),
  );
  return pequenas.includes(false);
};

/** Counts, in a frame that has no session, what its scripts change. */
const OBSERVAR = `(() => {
  const chave = Symbol.for("joca.mudancas");
  if (!globalThis[chave]) {
    const conta = (globalThis[chave] = { vezes: 0, desde: performance.timeOrigin });
    new MutationObserver(() => { conta.vezes += 1 }).observe(document, {
      subtree: true, childList: true, characterData: true, attributes: true,
    });
  }
  return globalThis[chave].desde + " " + globalThis[chave].vezes;
})()`;

/**
 * Tells whether a page changed between two readings: how many times each of its processes laid it out,
 * as a frame of another site has its own. The count belongs to the session, so each session stays open.
 */
export const contarMudancas = ({ page, cdp }: AbaLida) => {
  interface Contada {
    readonly numero: number;
    readonly sessao: Promise<CDPSession | "parte" | "sem sessao">;
  }
  const contadas = new WeakMap<Frame, Contada>();
  let navegacoes = 0;
  let abertas = 0;
  const abrir = async <S extends Pick<CDPSession, "send">>(sessao: S): Promise<S> => {
    await sessao.send("Performance.enable");
    return sessao;
  };
  let daPagina: Promise<Pick<CDPSession, "send">> | undefined;
  const daMolduraAberta = (moldura: Frame): Contada => {
    const antes = contadas.get(moldura);
    if (antes !== undefined) return antes;
    const esquecer = () => {
      if (contadas.get(moldura) === nova) contadas.delete(moldura);
    };
    const nova: Contada = {
      // A new session starts from zero, so it reads as a change.
      numero: ++abertas,
      sessao: page
        .context()
        .newCDPSession(moldura)
        .then(
          (sessao) => {
            sessao.on("close", esquecer);
            return abrir(sessao);
          },
          (cause: unknown) => (semSessaoPropria(cause) ? "sem sessao" : "parte"),
        ),
    };
    nova.sessao.catch(esquecer);
    contadas.set(moldura, nova);
    return nova;
  };
  const vezes = async (sessao: Pick<CDPSession, "send">) => {
    const { metrics } = await sessao.send("Performance.getMetrics");
    return metrics.find(({ name }) => name === "LayoutCount")?.value;
  };
  const ler = async (): Promise<string> => {
    const partes = await dentroDoPrazo(
      Promise.all([
        (daPagina ??= abrir(cdp)).then(vezes),
        ...molduras(page).map(async (moldura) => {
          const { numero, sessao } = daMolduraAberta(moldura);
          const aberta = await sessao;
          if (aberta === "parte") return numero;
          return `${numero}:${await (aberta === "sem sessao" ? moldura.evaluate<string>(OBSERVAR) : vezes(aberta))}`;
        }),
      ]),
    );
    return [navegacoes, ...partes].join(" ");
  };
  /** A frame that goes to another site changes process, and may get a session or lose it. */
  const navegou = (moldura: Frame) => {
    navegacoes += 1;
    const antes = contadas.get(moldura);
    contadas.delete(moldura);
    void antes?.sessao
      .then((sessao) => (typeof sessao === "string" ? undefined : sessao.detach()))
      .catch(() => {});
  };
  return { ler, navegou };
};
