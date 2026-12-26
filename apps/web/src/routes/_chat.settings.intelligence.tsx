import { createFileRoute } from "@tanstack/react-router";

import { validateProvidersSearch } from "../components/settings/providersSearch";
import { PaginaGrupo } from "../joca/definicoes/PaginaGrupo";

export const Route = createFileRoute("/_chat/settings/intelligence")({
  validateSearch: validateProvidersSearch,
  component: PaginaGrupo,
});
