// Joca Studio T3 — arranque das alterações do Joca.
// Ligado por uma só linha em `apps/web/src/main.tsx`.
// Tudo o que aqui está acrescenta ao T3 sem editar os ficheiros dele.

import { startJocaAreas } from "@t3tools/client-runtime/joca/arranque";

import { JOCA_AREA_STARTS } from "./registo/arranque";

// Uma frente = um módulo: cada agente só edita o seu.
import "./design";
import "./i18n";
import "./atualizacoes/pronta";

const stopJocaAreas = startJocaAreas(JOCA_AREA_STARTS, (area, error) =>
  console.error(`[joca] ${area} did not start`, error),
);
import.meta.hot?.dispose(stopJocaAreas);
