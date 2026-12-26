/**
 * An area fills its own `joca<Area>Rpc.ts`: `methods = { jocaAudioGet: "joca.audioGet" } as const`
 * and `rpcs = [Rpc.make(methods.jocaAudioGet, {...})] as const`. It never imports `rpc.ts`.
 */
import type * as Rpc from "effect/rpc/Rpc";
import type * as RpcSchema from "effect/rpc/RpcSchema";

import * as assistentes from "./jocaAssistentesRpc.ts";
import * as audio from "./jocaAudioRpc.ts";
import * as avisos from "./jocaAvisosRpc.ts";
import * as bots from "./jocaBotsRpc.ts";
import * as cofre from "./jocaCofreRpc.ts";
import * as conteudo from "./jocaConteudoRpc.ts";
import * as controlo from "./jocaControloRpc.ts";
import * as definicoes from "./jocaDefinicoesRpc.ts";
import * as ecra from "./jocaEcraRpc.ts";
import * as ficheiros from "./jocaFicheirosRpc.ts";
import * as gasto from "./jocaGastoRpc.ts";
import * as github from "./jocaGithubRpc.ts";
import * as memoria from "./jocaMemoriaRpc.ts";
import * as permissoes from "./jocaPermissoesRpc.ts";
import * as rotinas from "./jocaRotinasRpc.ts";
import * as skills from "./jocaSkillsRpc.ts";
import * as tradutor from "./jocaTradutorRpc.ts";
import * as virtual from "./jocaVirtualRpc.ts";
import { assertUniqueJocaKeys } from "./jocaUniqueKeys.ts";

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
  ficheiros,
  gasto,
  github,
  memoria,
  permissoes,
  rotinas,
  skills,
  tradutor,
  virtual,
] as const;

assertUniqueJocaKeys(
  "RPC key",
  AREAS.flatMap(({ methods }) => Object.keys(methods)),
);

export const JOCA_AREA_METHODS = {
  ...assistentes.methods,
  ...audio.methods,
  ...avisos.methods,
  ...bots.methods,
  ...cofre.methods,
  ...conteudo.methods,
  ...controlo.methods,
  ...definicoes.methods,
  ...ecra.methods,
  ...ficheiros.methods,
  ...gasto.methods,
  ...github.methods,
  ...memoria.methods,
  ...permissoes.methods,
  ...rotinas.methods,
  ...skills.methods,
  ...tradutor.methods,
  ...virtual.methods,
} as const;

export const JOCA_AREA_RPCS = [
  ...assistentes.rpcs,
  ...audio.rpcs,
  ...avisos.rpcs,
  ...bots.rpcs,
  ...cofre.rpcs,
  ...conteudo.rpcs,
  ...controlo.rpcs,
  ...definicoes.rpcs,
  ...ecra.rpcs,
  ...ficheiros.rpcs,
  ...gasto.rpcs,
  ...github.rpcs,
  ...memoria.rpcs,
  ...permissoes.rpcs,
  ...rotinas.rpcs,
  ...skills.rpcs,
  ...tradutor.rpcs,
  ...virtual.rpcs,
] as const;

type StreamTag<R> = R extends Rpc.Any
  ? Rpc.SuccessSchema<R> extends RpcSchema.Stream<infer _A, infer _E>
    ? R["_tag"]
    : never
  : never;

/** The area methods that keep sending. Clients subscribe to them instead of calling them. */
export type JocaAreaSubscriptionTag = StreamTag<(typeof JOCA_AREA_RPCS)[number]>;
