import { createFileRoute } from "@tanstack/react-router";

// JOCA: ARQ
import { ArquivoPage } from "../joca/arquivo/ArquivoPage";

export const Route = createFileRoute("/_chat/archive")({
  component: ArquivoPage,
});
