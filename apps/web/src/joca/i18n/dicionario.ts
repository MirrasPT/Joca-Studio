// Joca Studio — frente «tradução» (C10): o tradutor partilhado, com a marca e o crédito da web.

import {
  criarTradutor as criarDeFrases,
  type Tradutor,
} from "@t3tools/client-runtime/joca/dicionario";
import { jocaTextoDaMarca } from "@t3tools/client-runtime/joca/marca";
import type { JocaTexts } from "@t3tools/client-runtime/joca/textos";

import { JOCA_PROJECT_NOTICE_NAME } from "../licenca";

export type DicionarioJson = JocaTexts;
export type { Tradutor };

export function criarTradutor(...dicionarios: readonly DicionarioJson[]): Tradutor {
  const traduzir = criarDeFrases(jocaTextoDaMarca, dicionarios);
  return (texto) => {
    // A atribuição da licença MIT nunca perde o nome original (LICENCAS): «T3 Code {0}», do servidor,
    // trocava «T3 Code by T3 Tools Inc.» por «Joca Studio by T3 Tools Inc.».
    const resultado = traduzir(texto);
    return resultado?.includes(JOCA_PROJECT_NOTICE_NAME) === false &&
      texto.includes(JOCA_PROJECT_NOTICE_NAME)
      ? null
      : resultado;
  };
}
