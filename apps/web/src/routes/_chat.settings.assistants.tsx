import { createFileRoute } from "@tanstack/react-router";

import { validateScheduledTasksSearch } from "../components/settings/scheduledTasksSettings.logic";
import { PaginaGrupo } from "../joca/definicoes/PaginaGrupo";

export const Route = createFileRoute("/_chat/settings/assistants")({
  validateSearch: validateScheduledTasksSearch,
  component: PaginaGrupo,
});
