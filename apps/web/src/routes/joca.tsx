// JOCA: ASSIST — rota nua da janela flutuante do JOCA (`__root.tsx` devolve-a sem barra lateral nem hosts).
import { createFileRoute } from "@tanstack/react-router";

import { JanelaDoJoca } from "../joca/assistente/JanelaDoJoca";

export const Route = createFileRoute("/joca")({
  component: JanelaDoJoca,
});
