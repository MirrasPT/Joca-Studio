/**
 * Per area: `handlers = Effect.gen(...)` returning `{ [methods.jocaAudioGet]: (input) => ... }`, and
 * `services`, its layer. An area that needs another's service provides that area's `services`.
 */
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import type * as EnvironmentAuth from "../../auth/EnvironmentAuth.ts";
import * as assistentes from "../assistentes/rpc.ts";
import * as audio from "../audio/rpc.ts";
import * as avisos from "../avisos/rpc.ts";
import * as bots from "../bots/rpc.ts";
import * as cofre from "../cofre/rpc.ts";
import * as conteudo from "../conteudo/rpc.ts";
import * as controlo from "../controlo/rpc.ts";
import * as definicoes from "../definicoes/rpc.ts";
import * as ecra from "../ecra/rpc.ts";
import * as ficheiros from "../ficheiros/rpc.ts";
import * as gasto from "../gasto/rpc.ts";
import * as github from "../github/rpc.ts";
import * as memoria from "../memoria/rpc.ts";
import * as permissoes from "../permissoes/rpc.ts";
import * as rotinas from "../rotinas/rpc.ts";
import * as skills from "../skills/rpc.ts";
import * as tradutor from "../tradutor/rpc.ts";
import * as virtual from "../virtual/rpc.ts";

export const jocaAreaHandlers = Effect.fn("jocaAreaHandlers")(function* (
  session: Pick<EnvironmentAuth.AuthenticatedSession, "scopes" | "sessionId">,
) {
  return {
    ...(yield* assistentes.handlers),
    ...(yield* audio.handlers),
    ...(yield* avisos.handlers),
    ...(yield* bots.handlers),
    ...(yield* cofre.handlers),
    ...(yield* conteudo.handlers),
    ...(yield* controlo.handlers),
    ...(yield* definicoes.handlers),
    ...(yield* ecra.handlers),
    ...(yield* ficheiros.handlers(session.scopes)),
    ...(yield* gasto.handlers),
    ...(yield* github.handlers),
    ...(yield* memoria.handlers),
    ...(yield* permissoes.handlers(session.sessionId)),
    ...(yield* rotinas.handlers),
    ...(yield* skills.handlers),
    ...(yield* tradutor.handlers),
    ...(yield* virtual.handlers),
  };
});

export const layerJocaAreas = Layer.mergeAll(
  assistentes.services,
  audio.services,
  avisos.services,
  bots.services,
  cofre.services,
  conteudo.services,
  controlo.services,
  definicoes.services,
  ecra.services,
  ficheiros.services,
  gasto.services,
  github.services,
  memoria.services,
  permissoes.services,
  rotinas.services,
  skills.services,
  tradutor.services,
  virtual.services,
);
