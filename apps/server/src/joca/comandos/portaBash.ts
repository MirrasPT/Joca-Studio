/**
 * The only way a Bash or zsh command goes ahead without asking: the whole text, letter by letter,
 * fits this grammar, where both shells read the same thing. No variables, `$(…)`, loops, comments
 * or here-documents: with any of them the person is asked, and `ler.ts` still looks for what it
 * recognises. A sign added here has to survive `joca/scripts/testes/porta-bash.mjs`.
 */
import * as Schema from "effect/Schema";

/** Thrown at the first thing that is not on the lists. */
export class NaoPercebo extends Schema.TaggedError<NaoPercebo>()("NaoPercebo", {
  porque: Schema.String,
}) {}

export const desistir = (porque: string): never => {
  throw new NaoPercebo({ porque });
};

/** What is known of the names a PowerShell search hands on. */
export interface Achados {
  /** The glob every one of them matches. */
  readonly nomes?: string | undefined;
  readonly semModulos?: true;
}

/** One word as the program gets it. */
export interface Termo {
  readonly texto: string;
  /** Some path under this folder, not known which: what a PowerShell search hands on. */
  readonly sob?: string;
  readonly achados?: Achados | undefined;
  /** One of the names a wildcard became: a path and nothing else. */
  readonly glob?: true;
}

export const termo = (texto: string): Termo => ({ texto });

export interface PalavraDoBash {
  readonly texto: string;
  /** Without quotes: `~` at the start is the home folder, and `*` and `?` look for names. */
  readonly solta: boolean;
}
export interface OrdemDoBash {
  /** What stands before it; a new line counts as `;`. */
  readonly liga: ";" | "|" | "&&" | "||";
  readonly palavras: ReadonlyArray<PalavraDoBash>;
  /** The files its output goes to. */
  readonly saidas: ReadonlyArray<PalavraDoBash>;
}

const SIMPLES = String.raw`'[^'\0\r]*'`;
/** `!`, `$` and a grave accent mean something in there, and so does a bar before some signs. */
const DUPLA = String.raw`"(?:[^"$\x60\\!\0\r]|\\[^"$\x60\\!\n\0\r])*"`;
/** Where a word may end. `a>b` and `2>x` stuck to a word are not read. */
const FIM = String.raw`(?=[ \t\n;|&]|$)`;
const CITADA = new RegExp(`(?:${SIMPLES}|${DUPLA})${FIM}`, "uy");
/** `--format='%h %s'`: the name, then all of the value in quotes. */
const LONGA_CITADA = new RegExp(`(--[a-z][a-z-]*=)(${SIMPLES}|${DUPLA})${FIM}`, "uy");
const REVISAO = new RegExp(String.raw`HEAD(?:[~^]\d*)+${FIM}`, "uy");
/** `=x` is a program to zsh, so no word starts with it. */
const SOLTA = new RegExp(String.raw`(?:~(?=\/)|(?!=))[\w./:@%+,=*?-]+${FIM}|~${FIM}`, "uy");
const DESVIO = /[12]?>>?(?![>&|(!])[ \t]*/uy;
const PARA_O_OUTRO = new RegExp(String.raw`(?:2>&1|1?>&2)${FIM}`, "uy");
const LIGA = /&&|\|\||\|(?!&)|;|\n/uy;
/** Only `date` gets it, and it only says how the hour is written. */
const FUSO = /TZ=[A-Za-z][\w+-]*(?:\/[A-Za-z][\w+-]*)*[ \t]+(?=date(?:[ \t\n;|&]|$))/uy;
const NOME = /^(?:~?[\w./-]*\/)?[A-Za-z][\w.+-]*$/u;
const MAX_LETRAS = 20_000;

/** The commands in order; `null` when anything in the text is not in the grammar. */
export const lerPortaBash = (texto: string): ReadonlyArray<OrdemDoBash> | null => {
  if (texto.length > MAX_LETRAS) return null;
  let i = 0;
  const come = (padrao: RegExp): RegExpExecArray | null => {
    padrao.lastIndex = i;
    const achado = padrao.exec(texto);
    if (achado !== null) i = padrao.lastIndex;
    return achado;
  };
  const palavra = (): PalavraDoBash | null => {
    const citada = come(CITADA);
    if (citada !== null) return { texto: citada[0].slice(1, -1), solta: false };
    const longa = come(LONGA_CITADA);
    if (longa !== null) return { texto: longa[1]! + longa[2]!.slice(1, -1), solta: false };
    const revisao = come(REVISAO);
    if (revisao !== null) return { texto: revisao[0], solta: false };
    const solta = come(SOLTA);
    return solta === null ? null : { texto: solta[0], solta: true };
  };

  const ordens: Array<OrdemDoBash> = [];
  let liga: OrdemDoBash["liga"] = ";";
  for (;;) {
    // A line may be empty, and one may go on after `|`, `&&` or `||`.
    come(/[ \t\n]*/uy);
    if (i >= texto.length) return liga === ";" ? ordens : null;
    come(FUSO);
    const palavras: Array<PalavraDoBash> = [];
    const saidas: Array<PalavraDoBash> = [];
    for (;;) {
      if (come(PARA_O_OUTRO) === null) {
        const desvio = come(DESVIO) !== null;
        const lida = palavra();
        if (lida === null) return null;
        (desvio ? saidas : palavras).push(lida);
      }
      come(/[ \t]*/uy);
      if (i >= texto.length || /[;|&\n]/u.test(texto[i]!)) break;
    }
    const [programa] = palavras;
    if (programa === undefined || !programa.solta || !NOME.test(programa.texto)) return null;
    ordens.push({ liga, palavras, saidas });
    if (i >= texto.length) return ordens;
    const sinal = come(LIGA)?.[0];
    if (sinal === undefined) return null;
    liga = sinal === "\n" ? ";" : (sinal as OrdemDoBash["liga"]);
  }
};
