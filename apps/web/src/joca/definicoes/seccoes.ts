/** What draws each area's settings. An area only edits its own `joca/<area>/definicoes.tsx`. */
import type { JocaSettingsArea } from "@t3tools/client-runtime/state/joca-definicoes";

import { renderSection as assistentes } from "../assistentes/definicoes";
import { renderSection as audio } from "../audio/definicoes";
import { renderSection as avisos } from "../avisos/definicoes";
import { renderSection as cofre } from "../cofre/definicoes";
import { renderSection as controlo } from "../controlo/definicoes";
import { renderSection as definicoes } from "./definicoes";
import { renderSection as ecra } from "../ecra/definicoes";
import { renderSection as gasto } from "../gasto/definicoes";
import { renderSection as github } from "../github/definicoes";
import { renderSection as ligacao } from "../ligacao/definicoes";
import { renderSection as live } from "../live/definicoes";
import { renderSection as memoria } from "../memoria/definicoes";
import { renderSection as rotinas } from "../rotinas/definicoes";
import { renderSection as skills } from "../skills/definicoes";
import { renderSection as tradutor } from "../tradutor/definicoes";
import { renderSection as virtual } from "../virtual/definicoes";
import { renderSection as vozFora } from "../vozFora/definicoes";
import type { JocaSettingsRenderer } from "./tipos";

export const JOCA_SETTINGS_RENDERERS: Readonly<
  Record<JocaSettingsArea, JocaSettingsRenderer | null>
> = {
  assistentes,
  audio,
  avisos,
  cofre,
  controlo,
  definicoes,
  ecra,
  gasto,
  github,
  ligacao,
  live,
  memoria,
  rotinas,
  skills,
  tradutor,
  virtual,
  vozFora,
};
