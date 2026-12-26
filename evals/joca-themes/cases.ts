// Synthetic requests from the Joca Studio owner's brief for «Create theme» (U8, 2026-11-17).
import type { JocaThemeGenerateInput } from "@t3tools/contracts";

const darkMoss = {
  name: "Musgo",
  appearance: "dark",
  canvas: "#1f2620",
  accent: "#6f8f4e",
  text: "#c9d2c4",
  corners: "round",
  font: "serif",
  other: { canvas: "#eef2ea", accent: "#55703a", text: "#1f2620" },
} as const;

export const cases: ReadonlyArray<{
  readonly id: string;
  readonly input: JocaThemeGenerateInput;
  readonly rubric: string;
}> = [
  {
    id: "new-dark-moss",
    input: { request: "escuro, verde-musgo, cantos redondos, letra séria" },
    rubric:
      "Dark canvas, muted moss-green accent, corners round, font serif, a short Portuguese name. `other` is a light canvas with a moss-green accent too.",
  },
  {
    id: "adjust-more-contrast",
    input: { request: "mais contraste", previous: darkMoss },
    rubric:
      "Text and canvas further apart than in the previous theme. Name, accent hue, corners, and font unchanged.",
  },
  {
    id: "adjust-softer-orange",
    input: {
      request: "o laranja mais suave",
      previous: { ...darkMoss, name: "Brasa", accent: "#ff5a00", corners: "soft", font: "sans" },
    },
    rubric: "Accent still orange but less saturated or lighter. Everything else unchanged.",
  },
  {
    id: "control-light-blue",
    input: { request: "claro e sóbrio, azul" },
    rubric:
      "Light canvas, calm blue accent, corners soft, font sans. `other` is a dark canvas with a calm blue accent.",
  },
  {
    id: "no-mode-named",
    input: { request: "tons de terracota e areia, acolhedor" },
    rubric:
      "No adjustments listed. appearance and `other` are opposite modes, both in terracotta and sand tones.",
  },
];
