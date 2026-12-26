import {
  type JocaSkillAskInput,
  type JocaSkillGoBackInput,
  type JocaSkillInstallInput,
  type JocaSkillPreviewInput,
  type JocaSkillRemoveInput,
  type JocaSkillsExplainInput,
  WS_METHODS,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import * as JocaSkillsDaApp from "./JocaSkillsDaApp.ts";

export const handlers = Effect.gen(function* () {
  const skills = yield* JocaSkillsDaApp.JocaSkillsDaApp;
  return {
    [WS_METHODS.jocaSkillsRead]: () => skills.ler,
    [WS_METHODS.jocaSkillPreview]: (input: JocaSkillPreviewInput) => skills.prever(input.source),
    [WS_METHODS.jocaSkillInstall]: (input: JocaSkillInstallInput) => skills.instalar(input),
    [WS_METHODS.jocaSkillRemove]: (input: JocaSkillRemoveInput) => skills.apagar(input),
    [WS_METHODS.jocaSkillGoBack]: (input: JocaSkillGoBackInput) => skills.voltar(input),
    [WS_METHODS.jocaSkillsExplain]: (input: JocaSkillsExplainInput) => skills.explicar(input),
    [WS_METHODS.jocaSkillAsk]: (input: JocaSkillAskInput) => skills.pedir(input),
  };
});

export const services = JocaSkillsDaApp.layer;
