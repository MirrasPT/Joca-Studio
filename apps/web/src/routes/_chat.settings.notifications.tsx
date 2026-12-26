import { createFileRoute } from "@tanstack/react-router";

import { PaginaGrupo } from "../joca/definicoes/PaginaGrupo";

export const Route = createFileRoute("/_chat/settings/notifications")({
  component: PaginaGrupo,
});
