// B3.13: temas «T3 Code» (predefinido) e «T3 Chat» passam a «Graphite» e «Orchid», como no telemóvel (dono,
// 2026-11-16). Não pela camada de tradução: «T3 Code» sozinho também é o nome da app e aí dá «JOCA STUDIO».
// Troca-se o rótulo dos objetos do T3 em memória (lido ao desenhar: Definições, paleta, `aria-label`);
// o `id`, que é o que fica guardado, não muda.
import { BUILT_IN_THEMES } from "@t3tools/shared/themePalettes";

import { STANDARD_THEME_CARDS } from "~/components/settings/ThemePreviewCircles";

export const JOCA_T3_THEME_LABELS: Readonly<Record<string, string>> = {
  default: "Graphite",
  "t3-chat": "Orchid",
};

for (const tema of [...STANDARD_THEME_CARDS, ...BUILT_IN_THEMES]) {
  const label = JOCA_T3_THEME_LABELS[tema.id];
  if (label !== undefined) (tema as { label: string }).label = label;
}
