import { createFileRoute } from "@tanstack/react-router";

import { validateProvidersSearch } from "../components/settings/providersSearch";

// Lives inside a group now; the settings route redirects old links.
export const Route = createFileRoute("/_chat/settings/providers")({
  validateSearch: validateProvidersSearch,
});
