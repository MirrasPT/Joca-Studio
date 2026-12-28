/** One look at a folder answers for all the names a decision tries in it, most of which are not there. */
// oxlint-disable-next-line effecttsgo/node-builtin-import -- The folders one decision looks in, read once each.
import * as NodeFS from "node:fs";

import { aDecidir, gastar, lembrar } from "./orcamento.ts";

/** Others may open a file by a name that is not the one listed: `x.js.`, `PROGRA~1`, accents on a Mac. */
const NOME_SIMPLES = /^(.*[^/])\/([\w-](?:[\w.-]*[\w-])?)$/u;

const nomesEm = (pasta: string): ReadonlySet<string> | null => {
  gastar();
  let nomes: ReadonlyArray<string>;
  try {
    nomes = NodeFS.readdirSync(pasta);
  } catch (erro) {
    const { code } = erro as NodeJS.ErrnoException;
    return code === "ENOENT" || code === "ENOTDIR" ? new Set() : null;
  }
  gastar(nomes.length / 500);
  return new Set(nomes.map((um) => um.toLowerCase()));
};

/** False only when it is sure that there is no such file. */
export const podeEstar = (caminho: string): boolean => {
  if (!aDecidir()) return true;
  const [, pasta, nome] = NOME_SIMPLES.exec(caminho) ?? [];
  if (pasta === undefined || nome === undefined || /^[a-z]:$/iu.test(pasta)) return true;
  const nomes = lembrar(`nomes ${pasta}`, () => nomesEm(pasta));
  return nomes === null || nomes.has(nome.toLowerCase());
};
