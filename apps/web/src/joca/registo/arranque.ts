/** Areas that start with the app. An area only edits its own `joca/<area>/arranque.ts`. */
import { start as assistentes } from "../assistentes/arranque";
import { start as audio } from "../audio/arranque";
import { start as avisos } from "../avisos/arranque";
import { start as conteudo } from "../conteudo/arranque";
import { start as definicoes } from "../definicoes/arranque";
import { start as ecra } from "../ecra/arranque";
import { start as inicio } from "../inicio/arranque";
import { start as ligacao } from "../ligacao/arranque";
import { start as live } from "../live/arranque";
import { start as memoria } from "../memoria/arranque";
import { start as vozFora } from "../vozFora/arranque";

export const JOCA_AREA_STARTS = {
  assistentes,
  audio,
  avisos,
  conteudo,
  definicoes,
  inicio,
  ligacao,
  live,
  memoria,
  vozFora,
  // After the voice, so that its shortcut is registered first.
  ecra,
};
