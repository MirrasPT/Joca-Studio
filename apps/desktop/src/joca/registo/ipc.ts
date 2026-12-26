/**
 * Per area: `channels = { focus: "joca:voice-focus" } as const`, `installIpc` with `ipc.handle(...)`
 * (which refuses other windows), and a `bridge` the page calls as `window.jocaDesktop.<area>`.
 */
import { assertUniqueJocaKeys } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import { channels as atalhosChannels } from "../atalhos/canais.ts";
import { installIpc as atalhos } from "../atalhos/ipc.ts";
import { channels as atualizacoesChannels } from "../atualizacoes/canais.ts";
import { installIpc as atualizacoes } from "../atualizacoes/ipc.ts";
import { channels as avisosChannels } from "../avisos/canais.ts";
import { installIpc as avisos } from "../avisos/ipc.ts";
import { channels as cofreChannels } from "../cofre/canais.ts";
import { installIpc as cofre } from "../cofre/ipc.ts";
import { channels as controloChannels } from "../controlo/canais.ts";
import { installIpc as controlo } from "../controlo/ipc.ts";
import { channels as ecraChannels } from "../ecra/canais.ts";
import { installIpc as ecra } from "../ecra/ipc.ts";
import { channels as janelaChannels } from "../janela/canais.ts";
import { installIpc as janela } from "../janela/ipc.ts";
import { channels as liveChannels } from "../live/canais.ts";
import { installIpc as live } from "../live/ipc.ts";
import { channels as virtualChannels } from "../virtual/canais.ts";
import { installIpc as virtual } from "../virtual/ipc.ts";
import { channels as vozForaChannels } from "../vozFora/canais.ts";
import { installIpc as vozFora } from "../vozFora/ipc.ts";

const CHANNELS: ReadonlyArray<Readonly<Record<string, string>>> = [
  atalhosChannels,
  atualizacoesChannels,
  avisosChannels,
  cofreChannels,
  controloChannels,
  ecraChannels,
  janelaChannels,
  liveChannels,
  virtualChannels,
  vozForaChannels,
];
assertUniqueJocaKeys(
  "desktop channel",
  CHANNELS.flatMap((area) => Object.values(area)),
);

export const installJocaAreaIpc = Effect.gen(function* () {
  yield* atalhos;
  yield* atualizacoes;
  yield* avisos;
  yield* cofre;
  // The small window first: computer control shows «stopped» in it as soon as the app opens.
  yield* janela;
  yield* controlo;
  yield* ecra;
  yield* live;
  yield* virtual;
  yield* vozFora;
});
