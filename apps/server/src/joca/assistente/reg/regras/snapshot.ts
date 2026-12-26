// JOCA: REG — o nome de cada elemento por ref, a partir da árvore de acessibilidade do
// `preview_snapshot` (linhas `- <role> "<nome>" … [ref=<ref>]`, ServerBrowserPage.ts:738-760).
// Serve para reconhecer um clique em «Comprar» feito por `aria-ref`. Puro.

// The Chrome extension writes `button "<nome>" [ref_12]`.
const LINHA = /^\s*(?:- )?[\w-]+ "((?:[^"\\]|\\.)*)"[^\n]*?\[(?:ref=)?((?<==)[^\]\s]+|ref_\d+)\]/gm;
const MAX_NOMES = 2000;

export const nomesPorRef = (texto: string): Map<string, string> => {
  const nomes = new Map<string, string>();
  for (const [, nome, ref] of texto.matchAll(LINHA)) {
    if (nomes.size >= MAX_NOMES) break;
    nomes.set(ref!, nome!.replace(/\\(.)/g, "$1"));
  }
  return nomes;
};

/** The accessibility tree in a `preview_snapshot` result, wherever the result carries it. */
export const arvoreDoResultado = (resultado: unknown): string | null => {
  if (typeof resultado !== "object" || resultado === null) return null;
  const valor = resultado as {
    readonly accessibilityTree?: unknown;
    readonly structuredContent?: unknown;
    readonly encodedResult?: unknown;
    readonly content?: unknown;
  };
  if (typeof valor.accessibilityTree === "string") return valor.accessibilityTree;
  for (const dentro of [valor.structuredContent, valor.encodedResult]) {
    const arvore = arvoreDoResultado(dentro);
    if (arvore !== null) return arvore;
  }
  if (!Array.isArray(valor.content)) return null;
  const textos = valor.content.flatMap((bloco: unknown) =>
    typeof bloco === "object" &&
    bloco !== null &&
    (bloco as { type?: unknown }).type === "text" &&
    typeof (bloco as { text?: unknown }).text === "string"
      ? [(bloco as { text: string }).text]
      : [],
  );
  return textos.length === 0 ? null : textos.join("\n");
};
