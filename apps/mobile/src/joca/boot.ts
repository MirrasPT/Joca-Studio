// Joca Studio (app de telemóvel): ponto único de entrada do código nosso, importado por `index.ts`.
// Ficheiro do caller: as frentes não o editam; cada uma enche a sua função.
import { startJocaAreas } from "@t3tools/client-runtime/joca/arranque";

import {
  disposeOnFoundationReplace,
  type FoundationHotModule,
} from "../lib/foundation-fast-refresh";
import { startCasaDoJoca } from "./assistente/casa";
import { startJocaAtualizacoes } from "./atualizacoes/aoAbrir";
import { startJocaAvisos } from "./avisos/registoPush";
import { startJocaI18n } from "./i18n";
import { startJocaMarca } from "./marca";
import { JOCA_AREA_STARTS } from "./registo/arranque";
import { startJocaTheme } from "./theme";

declare const module: { readonly hot?: FoundationHotModule } | undefined;

startJocaTheme();
startJocaI18n();
startJocaMarca();
startJocaAvisos();
startJocaAtualizacoes();
startCasaDoJoca();
disposeOnFoundationReplace(
  typeof module === "undefined" ? undefined : module.hot,
  startJocaAreas(JOCA_AREA_STARTS, (area, error) =>
    console.error(`[joca] ${area} did not start`, error),
  ),
);
