// Joca Studio — os passos do guia de arranque e onde a pessoa ficou.
import * as Schema from "effect/Schema";

import { getLocalStorageItem } from "../../hooks/useLocalStorage";

export const PASSOS = [
  "conhecer",
  "inteligencia",
  "contas",
  "ferramentas",
  "cofre",
  "projetos",
  "assistente",
  "experimentar",
] as const;
export type Passo = (typeof PASSOS)[number];

export const CHAVE_DO_PASSO = "joca:guia:passo";
export const PassoGuardado = Schema.NullOr(Schema.Literals(PASSOS));

export const posicao = (passo: Passo) => PASSOS.indexOf(passo);
export const passoSeguinte = (passo: Passo): Passo =>
  PASSOS[Math.min(posicao(passo) + 1, PASSOS.length - 1)]!;
export const passoAnterior = (passo: Passo): Passo => PASSOS[Math.max(posicao(passo) - 1, 0)]!;

/** A guide left halfway: the app comes back to it even after it filled the workspace. */
export function guiaComecado(): boolean {
  try {
    return getLocalStorageItem(CHAVE_DO_PASSO, PassoGuardado) !== null;
  } catch {
    return false;
  }
}
