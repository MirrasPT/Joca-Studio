import { currentSettingsTrail } from "@t3tools/client-runtime/joca/indicacoes";
import { jocaCatalogoDaMarca } from "@t3tools/client-runtime/joca/marca";
import { initializeGT } from "gt-react-native";

import { DEFAULT_LOCALE, SUPPORTED_LOCALES } from "./locales";

// Committed catalogs, so forks and offline installs never reach GT's CDN. English is the source.
// Required on demand: Metro runs every statically imported module at startup, and only one
// locale's catalog is ever used.
const CATALOGS: Readonly<Record<string, () => unknown>> = {
  es: () => require("./translations/es.json"),
  zh: () => require("./translations/zh.json"),
  "pt-BR": () => require("./translations/pt-BR.json"),
  // JOCA: M-C10 — mais as frases com «T3» que o plugin da marca troca ao compilar (chave do GT muda)
  "pt-PT": () => ({
    ...require("./translations/pt-PT.json"),
    ...require("../joca/i18n/gt-marca-pt-PT.json"),
  }),
  fr: () => require("./translations/fr.json"),
  de: () => require("./translations/de.json"),
  ja: () => require("./translations/ja.json"),
  ko: () => require("./translations/ko.json"),
  pl: () => require("./translations/pl.json"),
  ru: () => require("./translations/ru.json"),
  sv: () => require("./translations/sv.json"),
};

initializeGT({
  defaultLocale: DEFAULT_LOCALE,
  locales: [...SUPPORTED_LOCALES],
  // JOCA: M-C10 — «Definições → …» aponta para onde a página está agora
  loadTranslations: async (locale: string) =>
    jocaCatalogoDaMarca(CATALOGS[locale]?.() ?? {}, currentSettingsTrail),
});
