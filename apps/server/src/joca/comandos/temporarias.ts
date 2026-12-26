/** The machine's temporary folders, by every name a command gives them. */
import * as NodeOS from "node:os";

import type { Palavra } from "./palavras.ts";

const barras = (caminho: string) => caminho.replaceAll("\\", "/");

/** On a Mac the system's own temporary folder is not `/tmp`, and agents use both. */
export const pastasTemporarias = (): ReadonlyArray<string> => [
  ...new Set([NodeOS.tmpdir(), "/tmp"]),
];

/** Stands for a folder `mktemp -d` makes: its real name is only known after it runs. */
export const deMktemp = (): string => `${barras(NodeOS.tmpdir()).replace(/\/$/u, "")}/mktemp`;

/** How many times a name is written without `$`: given a value, read into, unset. */
const vezesEscrita = (comando: string, nome: string): number =>
  comando.match(new RegExp(`(?<![$\\w{/.-])${nome}(?=\\+?=|[\\s;)]|$)`, "gu"))?.length ?? 0;

/**
 * The variables that hold a temporary folder in this command, and which: the system's own, unless
 * the command changes them, and the ones given nothing but a folder `mktemp -d` has just made.
 */
export const temporariasDo = (comando: string): ReadonlyMap<string, string> => {
  const lidas = new Map<string, string>();
  for (const nome of ["TMPDIR", "TEMP", "TMP"]) {
    const valor = process.env[nome];
    if (valor !== undefined && valor !== "" && vezesEscrita(comando, nome) === 0) {
      lidas.set(nome, barras(valor).replace(/\/$/u, ""));
    }
  }
  for (const [, nome] of comando.matchAll(
    /(?:^|[\s;&|({])([A-Za-z_]\w*)="?(?:\$\(|`)\s*mktemp\s+(?:-\w+\s+)*-\w*d\b[^)`;&|]*[)`]/gu,
  )) {
    if (vezesEscrita(comando, nome!) === 1) {
      lidas.set(nome!, deMktemp());
    }
  }
  return lidas;
};

const VARIAVEL_E_RESTO =
  /^\$(?:\{(\w+)(?::\?[^}]*|:-\/tmp\/?|%\/)?\}|(?:env:)?(\w+))((?:[\\/][^$`]*)?)$/iu;

/** `$TMPDIR/x`, or `$D/x` after `D=$(mktemp -d)`, as the path it is. */
export const comTemporaria = (
  palavra: Palavra,
  temporarias: ReadonlyMap<string, string>,
): Palavra => {
  const [, comChaves, solta, resto = ""] = VARIAVEL_E_RESTO.exec(palavra.texto) ?? [];
  const pasta = temporarias.get(comChaves ?? solta ?? "");
  return pasta === undefined
    ? palavra
    : { ...palavra, texto: `${pasta}${resto}`, dinamica: /[*?[{]/u.test(resto) };
};
