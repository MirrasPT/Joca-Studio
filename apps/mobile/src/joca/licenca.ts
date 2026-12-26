// JOCA: LICENCAS
// A licença MIT do T3 Code obriga a mostrar a atribuição: estes textos têm «T3 Code» e «T3 Tools Inc.» de
// propósito. O `plugin-babel.cjs` não toca neste ficheiro (senão trocava «T3 Code» por «JOCA STUDIO»).

import { linguaDaSessao } from "./i18n/texto";

/** Nome da entrada gerada de `third-party-licenses.config.json` que traz o texto completo do `LICENSE`. */
export const JOCA_PROJECT_NOTICE_NAME = "T3 Code by T3 Tools Inc.";

const ATTRIBUTION =
  "Joca Studio is made by Renato Ferreira. It is a fork of T3 Code by T3 Tools Inc., used under the MIT License.";
const ATTRIBUTION_PT =
  "O Joca Studio é feito por Renato Ferreira. Nasceu do T3 Code, da T3 Tools Inc., usado sob a licença MIT.";

export const jocaAttribution = () => (linguaDaSessao() === "pt-PT" ? ATTRIBUTION_PT : ATTRIBUTION);
