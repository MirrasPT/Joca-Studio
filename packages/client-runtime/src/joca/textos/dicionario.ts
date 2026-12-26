// Joca Studio: interface text to its translation, from dictionaries of whole phrases. Web translates its
// DOM with it; mobile, the text that arrives from the computer.
// Pure: takes a text and returns what to show, or `null` if nothing changes.

import { PROVIDER_DISPLAY_NAMES } from "@t3tools/contracts";

import { currentSettingsTrail } from "./indicacoes.ts";
import type { JocaTexts } from "./tipos.ts";

export type Tradutor = (texto: string) => string | null;

interface Padrao {
  readonly regex: RegExp;
  /** O mesmo com capturas gulosas: «Edit shortcut for {0}: {1}» com nomes que também têm «:». */
  readonly guloso: RegExp;
  readonly ordem: readonly number[];
  readonly traducao: string;
  /** What the typed captures add to the regex: it says nothing about how specific the pattern is. */
  readonly folga: number;
  /** Padrões cujo `{0}` é uma lista de frases de interface juntas com «, » (nunca nomes do utilizador). */
  readonly lista: boolean;
  readonly comAcao: boolean;
}

// O «Repor predefinições» lista as preferências a repor («Theme, Language»): só aqui se traduz item a item.
// Aqui o {1} é uma ação da app, que pode levar valores («delete files in /Users/x»): traduz-se inteiro.
const PADRAO_COM_ACAO = "{0} wants to {1}";
const PADROES_COM_LISTA = new Set(["This will reset: {0}.", "Still changed: {0}. Try again."]);

// What the app itself puts in one of its phrases. Any other value is a name, and stays as it is.
const VALORES_DA_APP = new Set(["a newer version"]);
// `{0}`, or typed: `{0:agente}` only takes one of the app's providers and `{1:id}` no spaces.
const VALOR = /\{\d+(?::[a-z]+)?\}/g;
const temPalavras = (padrao: string) =>
  /\p{L}{3}|\p{L}.*\P{L}\p{L}|^\p{L}{2}|\(\p{L}{2}/u.test(padrao.replace(VALOR, " "));

const escaparRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// Palavras das pontas de um texto, e as de um padrão só quando são literais inteiros (não colados a `{n}`).
const primeiraPalavra = (s: string) => /^\S+/.exec(s)?.[0] ?? "";
const ultimaPalavra = (s: string) => /\S+$/.exec(s)?.[0] ?? "";
const inicioLiteral = (s: string) => /^([^\s{}]+)(?=\s)/.exec(s)?.[1] ?? "";
const fimLiteral = (s: string) => /(?<=\s)([^\s{}]+)$/.exec(s)?.[1] ?? "";

const TIPOS: Readonly<Record<string, string>> = {
  agente: `(${Object.entries(PROVIDER_DISPLAY_NAMES)
    .flat()
    .map((nome) => escaparRegex(String(nome)))
    .join("|")})`,
  id: "(\\S+)",
};

function compilarPadrao(origem: string, traducao: string): Padrao {
  const ordem: number[] = [];
  let folga = 0;
  const partes = origem.split(/(\{\d+(?::[a-z]+)?\})/);
  const corpo = partes
    .map((parte, i) => {
      const m = /^\{(\d+)(?::([a-z]+))?\}$/.exec(parte);
      if (!m) return escaparRegex(parte).replace(/ /g, "\\s+");
      ordem.push(Number(m[1]));
      const tipo = m[2] === undefined ? undefined : TIPOS[m[2]];
      if (tipo !== undefined) {
        folga += tipo.length - "(.+?)".length;
        return tipo;
      }
      // «Delete {0} threads?» counts them: a name there belongs to «Delete {0}?».
      return /^ threads?\b/.test(partes[i + 1] ?? "") ? "([\\d.,\u00a0\u202f]+)" : "(.+?)";
    })
    .join("");
  return {
    regex: new RegExp(`^${corpo}$`),
    guloso: new RegExp(`^${corpo.replaceAll("(.+?)", "(.+)")}$`),
    ordem,
    traducao,
    folga,
    lista: PADROES_COM_LISTA.has(origem),
    comAcao: origem === PADRAO_COM_ACAO,
  };
}

/** How many words of its own a phrase or pattern has, values aside; a provider's name is one. */
const palavrasProprias = (origem: string) =>
  origem
    .replace(/\{\d+(?::id)?\}/g, " ")
    .split(/\s+/)
    .filter((palavra) => /\p{L}/u.test(palavra)).length;

/** The entries with at least `minimo` words of their own: the rest fit any line of prose. */
const soFrases = (
  tabela: Readonly<Record<string, string>>,
  minimo: number,
): Readonly<Record<string, string>> =>
  Object.fromEntries(
    Object.entries(tabela).filter(([origem]) => palavrasProprias(origem) >= minimo),
  );

// Short patterns that are still the app's own: old chats have them saved.
const CURTOS_DA_APP = ["Workspace preparation failed: {0}"];

// What a dictionary keeps to translate errors, which may carry what a program wrote.
/** Web, over the screen's text: a pattern needs four words of its own. */
export const errosNaWeb = ({ exatas, padroes }: JocaTexts): JocaTexts => ({
  exatas,
  padroes: {
    ...soFrases(padroes, 4),
    ...Object.fromEntries(
      CURTOS_DA_APP.flatMap((origem) => (padroes[origem] ? [[origem, padroes[origem]]] : [])),
    ),
  },
});
/** Mobile, over what arrives from the computer: two words for a phrase, three for a pattern. */
export const errosNoTelemovel = ({ exatas, padroes }: JocaTexts): JocaTexts => ({
  exatas: soFrases(exatas, 2),
  padroes: soFrases(padroes, 3),
});

/**
 * Cria o tradutor. Os padrões ficam em baldes pela 1.ª palavra literal (ou pela última, quando o padrão
 * começa por um valor), para cada texto testar só uma mão-cheia de expressões em vez de todas.
 */
export function criarTradutor(
  aplicarMarca: (texto: string) => string,
  dicionarios: readonly JocaTexts[],
): Tradutor {
  const daApp = (texto: string) => currentSettingsTrail(aplicarMarca(texto));
  const exatas = new Map<string, string>();
  const porInicio = new Map<string, Padrao[]>();
  const porFim = new Map<string, Padrao[]>();
  const soltos: Padrao[] = [];

  // Os dicionários seguintes sobrepõem-se aos anteriores (marca primeiro, depois a língua).
  // By shape: a typed pattern also replaces the same one written with plain values.
  const padroes = new Map<string, readonly [string, string]>();
  for (const dicionario of dicionarios) {
    for (const [en, pt] of Object.entries(dicionario.exatas)) {
      const final = daApp(pt);
      if (en !== final) exatas.set(en, final);
      else exatas.delete(en);
    }
    for (const [en, pt] of Object.entries(dicionario.padroes)) {
      padroes.set(en.replace(/:[a-z]+\}/g, "}"), [en, daApp(pt)]);
    }
  }
  for (const [en, pt] of padroes.values()) {
    // «Thread {0}» would rename any chat whose title starts with that word; GT translates that label.
    if (en === pt || en === "Thread {0}" || !temPalavras(en)) continue;
    const padrao = compilarPadrao(en, pt);
    const inicio = inicioLiteral(en);
    const fim = fimLiteral(en);
    const balde = inicio ? porInicio : fim ? porFim : null;
    const chave = inicio || fim;
    if (!balde) {
      soltos.push(padrao);
      continue;
    }
    const lista = balde.get(chave);
    if (lista) lista.push(padrao);
    else balde.set(chave, [padrao]);
  }

  // O padrão mais específico ganha: «Edit when clause for {0}» antes de «Edit {0}».
  const especificidade = (p: Padrao) =>
    p.regex.source.length - p.folga - p.ordem.length * "(.+?)".length;
  for (const lista of [...porInicio.values(), ...porFim.values(), soltos]) {
    lista.sort((a, b) => especificidade(b) - especificidade(a));
  }

  const traduzirAcao = (valor: string): string => {
    const traduzida = traduzirNucleo(valor.charAt(0).toUpperCase() + valor.slice(1));
    return traduzida === null ? valor : traduzida.charAt(0).toLowerCase() + traduzida.slice(1);
  };

  const valoresDe = (padrao: Padrao, m: RegExpExecArray) => {
    const lista: string[] = [];
    let porTraduzir = 0;
    padrao.ordem.forEach((indice, grupo) => {
      const valor = m[grupo + 1] ?? "";
      const traduzido = padrao.lista
        ? valor
            .split(", ")
            .map((item) => exatas.get(item) ?? item)
            .join(", ")
        : padrao.comAcao && indice === 1
          ? traduzirAcao(valor)
          : VALORES_DA_APP.has(valor)
            ? (exatas.get(valor) ?? valor)
            : valor;
      if (traduzido === valor && /[A-Za-z]{2}.*:|[A-Za-z]{2} [A-Za-z]/.test(valor)) porTraduzir++;
      lista[indice] = traduzido;
    });
    return { lista, porTraduzir };
  };

  // Um chat sem título chama-se «New thread», e esse nome entra já dentro de frases em português
  // («Arquivar o chat «New thread»», «Mudar de chat: New thread»).
  const chatSemTitulo = exatas.get("New thread");
  const nomearChatSemTitulo = (texto: string) =>
    chatSemTitulo === undefined
      ? texto
      : texto.replace(/(«|: |^Mensagem | para )New thread(?=»|$)/, `$1${chatSemTitulo}`);

  const cache = new Map<string, string | null>();
  // «Checkout atual» is already a translation, but it also fits the English pattern «Checkout {0}».
  const traduzidas = new Set(exatas.values());

  function traduzirNucleo(nucleo: string): string | null {
    const exata = exatas.get(nucleo);
    if (exata !== undefined) return exata;
    if (traduzidas.has(nucleo)) return null;
    // Dicas com o atalho no fim («Start voice input (⇧⌘D)», `ShortcutTooltip`): a frase exata antes dos
    // padrões, senão «Start {0}» apanha-a e fica «Iniciar voice input (⇧⌘D)». Atalho = um só token entre
    // parênteses com modificador («(⌘K)», «(Ctrl+Shift+D)») ou tecla com nome («(Esc)»); não «(optional)».
    const atalho = /^(.+?) (\([^\s()]{1,24}\))$/.exec(nucleo);
    if (
      atalho &&
      /[⌘⇧⌥⌃+]|^\((Esc|Enter|Tab|Space|Backspace|Delete|F\d{1,2})\)$/.test(atalho[2]!)
    ) {
      const frase = exatas.get(atalho[1]!);
      if (frase !== undefined) return `${frase} ${atalho[2]}`;
    }
    // Frases conhecidas escritas a seguir umas às outras no mesmo texto, antes dos
    // padrões: «{0}, and {1}» apanhava-as e traduzia só metade.
    const frases = nucleo.split(/(?<=[.!?]) (?=[A-Z0-9])/);
    if (frases.length > 1) {
      const traducoes = frases.map((frase) => exatas.get(frase));
      if (traducoes.every((frase) => frase !== undefined)) return traducoes.join(" ");
    }
    for (const lista of [
      porInicio.get(primeiraPalavra(nucleo)),
      porFim.get(ultimaPalavra(nucleo)),
      soltos,
    ]) {
      if (!lista) continue;
      for (const padrao of lista) {
        const m = padrao.regex.exec(nucleo);
        if (!m) continue;
        // Capturas curtas primeiro; se ficar um valor por traduzir, as gulosas podem cortar melhor.
        let valores = valoresDe(padrao, m);
        if (valores.porTraduzir > 0) {
          const g = padrao.guloso.exec(nucleo);
          const alternativa = g ? valoresDe(padrao, g) : null;
          if (alternativa && alternativa.porTraduzir < valores.porTraduzir) valores = alternativa;
        }
        return padrao.traducao.replace(
          /\{(\d+)(?::[a-z]+)?\}/g,
          (_, i: string) => valores.lista[Number(i)] ?? "",
        );
      }
    }
    // Listas que o T3 junta com « · » («In 1 hour · This evening · Tomorrow»): por partes, só se
    // todas as partes com letras tiverem tradução.
    if (nucleo.includes(" · ")) {
      const partes = nucleo.split(" · ");
      const emPartes = partes.map((p) => (/[A-Za-z]/.test(p) ? traduzirNucleo(p) : p));
      if (emPartes.every((p) => p !== null)) return emPartes.join(" · ");
    }
    return null;
  }

  return (texto) => {
    const guardado = cache.get(texto);
    if (guardado !== undefined) return guardado;
    // Os espaços das pontas pertencem à composição (JSX «{n} files»); o núcleo é o que se procura.
    const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(texto);
    const [antes, nucleoBruto, depois] = m ? [m[1], m[2], m[3]] : ["", texto, ""];
    let resultado: string | null = null;
    if (nucleoBruto && /[A-Za-z]/.test(nucleoBruto)) {
      const nucleo = nucleoBruto.replace(/\s+/g, " ");
      // O T3 junta às vezes pontuação a uma frase do dicionário («${hint}.»): tenta-se sem ela.
      const pontuacao = /[.:…]$/.exec(nucleo)?.[0] ?? "";
      const semPontuacao = pontuacao ? traduzirNucleo(nucleo.slice(0, -1)) : null;
      const traduzido =
        traduzirNucleo(nucleo) ??
        (semPontuacao === null ? null : semPontuacao.replace(/[.:…]$/, "") + pontuacao);
      const final = nomearChatSemTitulo(traduzido ?? nucleoBruto);
      if (final !== nucleoBruto) resultado = antes + final + depois;
    }
    if (resultado === texto) resultado = null;
    if (cache.size > 20_000) cache.clear();
    cache.set(texto, resultado);
    return resultado;
  };
}
