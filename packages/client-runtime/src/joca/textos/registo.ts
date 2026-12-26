/**
 * Interface texts by area, for web and mobile. An area writes English in its components and the
 * pt-PT pair in its own file here; no catalog is regenerated.
 */
import { texts as assistentes } from "./assistentes.ts";
import { texts as audio } from "./audio.ts";
import { texts as avisos } from "./avisos.ts";
import { texts as bots } from "./bots.ts";
import { texts as cofre } from "./cofre.ts";
import { texts as conteudo } from "./conteudo.ts";
import { texts as controlo } from "./controlo.ts";
import { texts as definicoes } from "./definicoes.ts";
import { texts as ecra } from "./ecra.ts";
import { texts as erros } from "./erros.ts";
import { texts as ficheiros } from "./ficheiros.ts";
import { texts as gasto } from "./gasto.ts";
import { texts as geral } from "./geral.ts";
import { texts as github } from "./github.ts";
import { texts as inicio } from "./inicio.ts";
import { texts as ligacao } from "./ligacao.ts";
import { texts as live } from "./live.ts";
import { texts as memoria } from "./memoria.ts";
import { texts as modelosVoz } from "./modelosVoz.ts";
import { texts as permissoes } from "./permissoes.ts";
import { texts as rotinas } from "./rotinas.ts";
import { texts as skills } from "./skills.ts";
import { texts as tradutor } from "./tradutor.ts";
import { texts as virtual } from "./virtual.ts";
import { texts as vozFora } from "./vozFora.ts";
import type { JocaTexts } from "./tipos.ts";

export type { JocaTexts };

function merge(areas: ReadonlyArray<JocaTexts>, kind: keyof JocaTexts): Record<string, string> {
  const merged: Record<string, string> = {};
  for (const area of areas) {
    for (const [english, portuguese] of Object.entries(area[kind])) {
      if (Object.hasOwn(merged, english) && merged[english] !== portuguese) {
        throw new Error(`Two areas translate "${english}" differently.`);
      }
      merged[english] = portuguese;
    }
  }
  return merged;
}

const AREAS = [
  assistentes,
  audio,
  avisos,
  bots,
  cofre,
  conteudo,
  controlo,
  definicoes,
  ecra,
  erros,
  ficheiros,
  gasto,
  geral,
  github,
  inicio,
  ligacao,
  live,
  memoria,
  modelosVoz,
  permissoes,
  rotinas,
  skills,
  tradutor,
  virtual,
  vozFora,
];

export const JOCA_AREA_TEXTS: JocaTexts = {
  exatas: merge(AREAS, "exatas"),
  padroes: merge(AREAS, "padroes"),
};
