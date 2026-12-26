import { bridge as atalhos } from "../atalhos/preload.ts";
import { bridge as atualizacoes } from "../atualizacoes/preload.ts";
import { bridge as avisos } from "../avisos/preload.ts";
import { bridge as cofre } from "../cofre/preload.ts";
import { bridge as controlo } from "../controlo/preload.ts";
import { bridge as ecra } from "../ecra/preload.ts";
import { bridge as janela } from "../janela/preload.ts";
import { bridge as live } from "../live/preload.ts";
import { bridge as virtual } from "../virtual/preload.ts";
import { bridge as vozFora } from "../vozFora/preload.ts";

/** `window.jocaDesktop.<area>`; see `ipc.ts` here for how an area fills its part. */
export const jocaAreaBridges = {
  atalhos,
  atualizacoes,
  avisos,
  cofre,
  controlo,
  ecra,
  janela,
  live,
  virtual,
  vozFora,
};
