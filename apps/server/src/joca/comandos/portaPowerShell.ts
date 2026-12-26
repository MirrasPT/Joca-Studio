/**
 * The only way a PowerShell command goes ahead without asking: the whole text, letter by letter,
 * fits this grammar, so there is one way to read it. `estritoPowerShell.ts` reads much more, but
 * only to refuse and to say on the card what was seen. When something ordinary does not fit, the
 * person is asked: a sign added here has to survive `joca/scripts/testes/porta-powershell.mjs`.
 */
import type { Assinatura } from "./estritoPowerShell.ts";

export interface PalavraDaPorta {
  readonly texto: string;
  readonly citada: boolean;
}
export interface OrdemDaPorta {
  readonly nome: string;
  readonly args: ReadonlyArray<PalavraDaPorta>;
  /** `2>$null`, `>$null`. */
  readonly desvios: ReadonlyArray<string>;
  /** PowerShell's own, checked against its parameters; any other is a program, asked by its name. */
  readonly daCasa: boolean;
}

const LETRAS = /^[ -~\r\n]*$/u;
const CITADA = /^(?:'[^'"`$]+'|"[^'"`$]+")$/u;
const SOLTA = /^[\w./\\:*-]+$/u;
/** Of a program: `-a.b` and `-a:b` reach it in pieces, or not, by the version. */
const OPCAO = /^(?:-[A-Za-z0-9]+|--[A-Za-z][A-Za-z-]*|--)$/u;
/** PowerShell takes these for numbers, and may write them back in another way: `0x10`, `1kb`, `1.0`. */
const TALVEZ_NUMERO =
  /^-?(?:0[xb][\da-f]*|\.?\d[\d.]*(?:e[-+]?\d+)?)(?:[a-z]{0,2})(?:[kmgtp]b)?$/iu;
const NUMERO = /^-?(?:0|[1-9]\d{0,8})$/u;
const DESVIO = /^2?>\$null$/u;
const COM_CURINGA = new Set(["path", "filter", "include", "exclude", "name", "property"]);
const SE_FALHAR = /^(?:silentlycontinue|continue|stop|ignore)$/iu;
export const PALAVRAS_DA_LINGUA =
  /^(?:if|else|elseif|function|filter|while|do|until|for|foreach|switch|try|catch|finally|throw|trap|return|break|continue|exit|param|dynamicparam|begin|process|end|clean|class|enum|using|data|from|var|define|in|static|hidden|public|private|base|workflow|parallel|sequence|inlinescript|configuration)$/iu;

const palavraDe = (texto: string): PalavraDaPorta | null => {
  if (CITADA.test(texto)) return { texto: texto.slice(1, -1), citada: true };
  if (!SOLTA.test(texto) || (TALVEZ_NUMERO.test(texto) && !NUMERO.test(texto))) return null;
  return { texto, citada: false };
};

/** Each parameter whole, known, given once, and with one plain value when it takes one. */
const cabeNaAssinatura = (
  args: ReadonlyArray<PalavraDaPorta>,
  { posicoes, varias, valores, interruptores }: Assinatura,
): boolean => {
  const dados = new Set<string>();
  const serve = (valor: PalavraDaPorta | undefined, qual: string) =>
    valor !== undefined &&
    !valor.texto.startsWith("-") &&
    (valor.citada || !valor.texto.includes("*") || COM_CURINGA.has(qual));
  const soltas: Array<PalavraDaPorta> = [];
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i]!;
    if (arg.citada || !arg.texto.startsWith("-")) {
      soltas.push(arg);
      continue;
    }
    const qual = arg.texto.slice(1).toLowerCase();
    if (dados.has(qual)) return false;
    dados.add(qual);
    if (interruptores.has(qual)) continue;
    const valor = args[(i += 1)];
    if (qual === "erroraction" ? !SE_FALHAR.test(valor?.texto ?? "") : !valores.has(qual)) {
      return false;
    }
    if (!serve(valor, qual)) return false;
  }
  const livres = posicoes.filter(
    (qual) => !dados.has(qual) && !(qual === "path" && dados.has("literalpath")),
  );
  return soltas.every((solta, onde) => {
    const qual = livres[onde] ?? (varias ? posicoes.at(-1) : undefined);
    return qual !== undefined && serve(solta, qual);
  });
};

/** The commands, pipeline by pipeline; `null` when anything in the text is not in the grammar. */
export const lerPorta = (
  texto: string,
  assinatura: (nome: string) => Assinatura | null,
): ReadonlyArray<ReadonlyArray<OrdemDaPorta>> | null => {
  if (texto.length > 20_000 || !LETRAS.test(texto)) return null;
  const cadeias: Array<ReadonlyArray<OrdemDaPorta>> = [];
  for (const linha of texto.split(/\r?\n/u)) {
    // Quotes count only around a whole word, so between them there is no other sign to look for.
    const fichas = linha.match(/(?<= |^)(?:'[^']*'|"[^"]*")(?= |$)|[^ ]+/gu) ?? [];
    let cadeia: Array<OrdemDaPorta> = [];
    let ordem: Array<string> = [];
    const fecharOrdem = (): boolean => {
      const [nome = "", ...resto] = ordem;
      ordem = [];
      if (!/^[A-Za-z][\w.-]*$/u.test(nome) || PALAVRAS_DA_LINGUA.test(nome)) return false;
      const conhecida = assinatura(nome.toLowerCase());
      if (conhecida === null && /^[a-z]+-[a-z]+$/iu.test(nome)) return false;
      const desvios = resto.filter((um) => DESVIO.test(um));
      if (new Set(desvios).size < desvios.length) return false;
      const args = resto.filter((um) => !DESVIO.test(um)).map(palavraDe);
      if (!args.every((um) => um !== null)) return false;
      if (
        conhecida === null
          ? args.some(
              ({ texto: um, citada }) =>
                !citada && (um.includes("*") || (um.startsWith("-") && !OPCAO.test(um))),
            )
          : !cabeNaAssinatura(args, conhecida)
      ) {
        return false;
      }
      cadeia.push({ nome, args, desvios, daCasa: conhecida !== null });
      return true;
    };
    for (const ficha of fichas) {
      if (ficha !== "|" && ficha !== ";") {
        ordem.push(ficha);
        continue;
      }
      if (!fecharOrdem()) return null;
      if (ficha === "|") continue;
      cadeias.push(cadeia);
      cadeia = [];
    }
    if (ordem.length === 0 && cadeia.length === 0) continue;
    if (!fecharOrdem()) return null;
    cadeias.push(cadeia);
  }
  return cadeias;
};
