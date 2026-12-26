// JOCA: USO — o registo local do uso do Joca Studio: que partes da interface o dono abre. As
// ferramentas do `/mcp` registam-se no servidor, sem passar por aqui. Nunca leva conteúdo:
// só o nome da parte (um modelo de rota, um tipo de painel) e a hora.
import * as Schema from "effect/Schema";

/**
 * `rota:/settings/general`, `painel:terminal`, `joca:voz-live`. Modelos de rota levam `$param`,
 * nunca o valor; o padrão fecha a porta a URLs, caminhos com espaços e texto livre.
 */
export const JocaUsoParte = Schema.String.check(
  Schema.isMaxLength(120),
  Schema.isPattern(/^(rota|painel|joca):[A-Za-z0-9_$./-]{1,110}$/),
);
export type JocaUsoParte = typeof JocaUsoParte.Type;

export const JocaUsoEventoDaInterface = Schema.Struct({
  parte: JocaUsoParte,
  /** Milissegundos desde 1970, no relógio do cliente. */
  t: Schema.Number,
});
export type JocaUsoEventoDaInterface = typeof JocaUsoEventoDaInterface.Type;

export const JocaUsoRegistarInput = Schema.Struct({
  eventos: Schema.Array(JocaUsoEventoDaInterface).check(Schema.isMaxLength(500)),
});
export type JocaUsoRegistarInput = typeof JocaUsoRegistarInput.Type;
