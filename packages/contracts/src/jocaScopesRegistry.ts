/**
 * Each method of an area goes in `clientScopes` when clients also hide the action, or else in
 * `serverScopes`: `{ [methods.jocaAudioGet]: AuthOrchestrationReadScope } as const`.
 */
import * as assistentes from "./jocaAssistentesScopes.ts";
import * as audio from "./jocaAudioScopes.ts";
import * as avisos from "./jocaAvisosScopes.ts";
import * as bots from "./jocaBotsScopes.ts";
import * as cofre from "./jocaCofreScopes.ts";
import * as conteudo from "./jocaConteudoScopes.ts";
import * as controlo from "./jocaControloScopes.ts";
import * as definicoes from "./jocaDefinicoesScopes.ts";
import * as ecra from "./jocaEcraScopes.ts";
import * as ficheiros from "./jocaFicheirosScopes.ts";
import * as gasto from "./jocaGastoScopes.ts";
import * as github from "./jocaGithubScopes.ts";
import * as memoria from "./jocaMemoriaScopes.ts";
import * as permissoes from "./jocaPermissoesScopes.ts";
import * as rotinas from "./jocaRotinasScopes.ts";
import * as skills from "./jocaSkillsScopes.ts";
import * as tradutor from "./jocaTradutorScopes.ts";
import * as virtual from "./jocaVirtualScopes.ts";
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
  "RPC scope",
  AREAS.flatMap(({ serverScopes, clientScopes }) => [
    ...Object.keys(serverScopes),
    ...Object.keys(clientScopes),
  ]),
);

export const JOCA_AREA_SERVER_SCOPES = {
  ...assistentes.serverScopes,
  ...audio.serverScopes,
  ...avisos.serverScopes,
  ...bots.serverScopes,
  ...cofre.serverScopes,
  ...conteudo.serverScopes,
  ...controlo.serverScopes,
  ...definicoes.serverScopes,
  ...ecra.serverScopes,
  ...ficheiros.serverScopes,
  ...gasto.serverScopes,
  ...github.serverScopes,
  ...memoria.serverScopes,
  ...permissoes.serverScopes,
  ...rotinas.serverScopes,
  ...skills.serverScopes,
  ...tradutor.serverScopes,
  ...virtual.serverScopes,
} as const;

export const JOCA_AREA_CLIENT_SCOPES = {
  ...assistentes.clientScopes,
  ...audio.clientScopes,
  ...avisos.clientScopes,
  ...bots.clientScopes,
  ...cofre.clientScopes,
  ...conteudo.clientScopes,
  ...controlo.clientScopes,
  ...definicoes.clientScopes,
  ...ecra.clientScopes,
  ...ficheiros.clientScopes,
  ...gasto.clientScopes,
  ...github.clientScopes,
  ...memoria.clientScopes,
  ...permissoes.clientScopes,
  ...rotinas.clientScopes,
  ...skills.clientScopes,
  ...tradutor.clientScopes,
  ...virtual.clientScopes,
} as const;

export const JOCA_AREA_AGGREGATES = {
  ...assistentes.aggregates,
  ...audio.aggregates,
  ...avisos.aggregates,
  ...bots.aggregates,
  ...cofre.aggregates,
  ...conteudo.aggregates,
  ...controlo.aggregates,
  ...definicoes.aggregates,
  ...ecra.aggregates,
  ...ficheiros.aggregates,
  ...gasto.aggregates,
  ...github.aggregates,
  ...memoria.aggregates,
  ...permissoes.aggregates,
  ...rotinas.aggregates,
  ...skills.aggregates,
  ...tradutor.aggregates,
  ...virtual.aggregates,
} as const;
