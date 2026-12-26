// JOCA: LICENCAS
// A licença MIT do T3 Code obriga a mostrar a atribuição: estes textos têm «T3 Code» e «T3 Tools Inc.» de
// propósito. Ficam fora do dicionário de marca (só frases conhecidas mudam) e são marcados com
// `data-joca-sem-traducao` onde se mostram.

/** Nome da entrada gerada de `third-party-licenses.config.json` que traz o texto completo do `LICENSE`. */
export const JOCA_PROJECT_NOTICE_NAME = "T3 Code by T3 Tools Inc.";

const ATTRIBUTION =
  "Joca Studio is made by Renato Ferreira. It is a fork of T3 Code by T3 Tools Inc., used under the MIT License.";
const ATTRIBUTION_PT =
  "O Joca Studio é feito por Renato Ferreira. Nasceu do T3 Code, da T3 Tools Inc., usado sob a licença MIT.";

/** In the app's language: the brand layer leaves these texts alone, so it cannot translate them. */
export const jocaAttribution = (locale: string) =>
  locale === "pt-PT" ? ATTRIBUTION_PT : ATTRIBUTION;
