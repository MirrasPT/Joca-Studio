/**
 * Per area: `clientFields = { jocaExample: Schema.Boolean.pipe(Schema.withDecodingDefault(...)) }`.
 * A `serverFields` key repeats in `patchFields` as `Schema.optionalKey(...)`, or it cannot change.
 */
import * as assistentes from "./jocaAssistentesSettings.ts";
import * as audio from "./jocaAudioSettings.ts";
import * as avisos from "./jocaAvisosSettings.ts";
import * as cofre from "./jocaCofreSettings.ts";
import * as controlo from "./jocaControloSettings.ts";
import * as ecra from "./jocaEcraSettings.ts";
import * as github from "./jocaGithubSettings.ts";
import * as live from "./jocaLiveSettings.ts";
import * as memoria from "./jocaMemoriaSettings.ts";
import * as preferencias from "./jocaPreferenciasSettings.ts";
import * as rotinas from "./jocaRotinasSettings.ts";
import * as tradutor from "./jocaTradutorSettings.ts";
import * as vozFora from "./jocaVozForaSettings.ts";
import { assertUniqueJocaKeys } from "./jocaUniqueKeys.ts";

const AREAS = [
  assistentes,
  audio,
  avisos,
  cofre,
  controlo,
  ecra,
  github,
  live,
  memoria,
  preferencias,
  rotinas,
  tradutor,
  vozFora,
] as const;

for (const kind of ["clientFields", "serverFields", "patchFields", "projectFields"] as const) {
  assertUniqueJocaKeys(
    `setting in ${kind}`,
    AREAS.flatMap((area) => Object.keys(area[kind])),
  );
}

export const JOCA_CLIENT_FIELDS = {
  ...assistentes.clientFields,
  ...audio.clientFields,
  ...avisos.clientFields,
  ...cofre.clientFields,
  ...controlo.clientFields,
  ...ecra.clientFields,
  ...github.clientFields,
  ...live.clientFields,
  ...memoria.clientFields,
  ...preferencias.clientFields,
  ...rotinas.clientFields,
  ...tradutor.clientFields,
  ...vozFora.clientFields,
};

export const JOCA_SERVER_FIELDS = {
  ...assistentes.serverFields,
  ...audio.serverFields,
  ...avisos.serverFields,
  ...cofre.serverFields,
  ...controlo.serverFields,
  ...ecra.serverFields,
  ...github.serverFields,
  ...live.serverFields,
  ...memoria.serverFields,
  ...preferencias.serverFields,
  ...rotinas.serverFields,
  ...tradutor.serverFields,
  ...vozFora.serverFields,
};

export const JOCA_PATCH_FIELDS = {
  ...assistentes.patchFields,
  ...audio.patchFields,
  ...avisos.patchFields,
  ...cofre.patchFields,
  ...controlo.patchFields,
  ...ecra.patchFields,
  ...github.patchFields,
  ...live.patchFields,
  ...memoria.patchFields,
  ...preferencias.patchFields,
  ...rotinas.patchFields,
  ...tradutor.patchFields,
  ...vozFora.patchFields,
};

export const JOCA_PROJECT_FIELDS = {
  ...assistentes.projectFields,
  ...audio.projectFields,
  ...avisos.projectFields,
  ...cofre.projectFields,
  ...controlo.projectFields,
  ...ecra.projectFields,
  ...github.projectFields,
  ...live.projectFields,
  ...memoria.projectFields,
  ...preferencias.projectFields,
  ...rotinas.projectFields,
  ...tradutor.projectFields,
  ...vozFora.projectFields,
};
