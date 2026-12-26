import { currentSettingsTrail } from "@t3tools/client-runtime/joca/indicacoes";
import { jocaCatalogoDaMarca, jocaTextoDaMarca } from "@t3tools/client-runtime/joca/marca";
import { initializeGT } from "gt-react";

import { loadOptionalChunk } from "../lib/chunkReloadGuard";
import { SOURCE_LOCALE, SUPPORTED_LOCALES } from "./locales";

// English too: its catalog is the source with «chat» and «Joca Studio», swapped before any name is
// put into a phrase, so notices need no swap of their own.
async function loadTranslations(locale: string): Promise<unknown> {
  const module: { default: unknown } = await loadOptionalChunk(
    () => import(`./translations/${locale}.json`),
  );
  return jocaCatalogoDaMarca(module.default, (texto) =>
    currentSettingsTrail(jocaTextoDaMarca(texto)),
  );
}

initializeGT({
  defaultLocale: SOURCE_LOCALE,
  locales: [...SUPPORTED_LOCALES],
  loadTranslations,
});
