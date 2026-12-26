// Joca Studio — U8: do rascunho que o modelo devolve a um tema da app, pelo caminho dos temas
// publicados do T3 (`publishedThemeDefinitions`: todas as cores derivadas de fundo + acento).
import type { JocaThemeDraft } from "@t3tools/contracts";

import {
  createVividThemeColors,
  publishedThemeDefinitions,
  themeIdFromName,
  type ThemeDefinition,
} from "../../themePalette";

// Raios: `--radius` é a base da escala do T3 (index.css: sm R-4 … 3xl R+12; omissão 0,5 rem).
// «round» usa o R do Joca (12 px, `design.css`); «sharp» deixa os cantos pequenos quase retos.
const CORNERS_CSS: Readonly<Record<JocaThemeDraft["corners"], string>> = {
  sharp: ":root { --radius: 4px; --control-radius: 2px; }",
  soft: "",
  round: ":root { --radius: 12px; --control-radius: 8px; }",
};

// `!important`: a letra escolhida nas Definições vai inline na raiz e ganharia a uma regra normal.
const FONT_CSS: Readonly<Record<JocaThemeDraft["font"], string>> = {
  sans: "",
  serif:
    ':root { --font-sans: ui-serif, "New York", Georgia, "Times New Roman", serif !important; }',
  mono: ':root { --font-sans: "JetBrains Mono", ui-monospace, "SF Mono", Menlo, monospace !important; }',
};

/** `null` quando o nome dá um id reservado do T3 («dark», «grove»…). */
export function jocaDraftTheme(draft: JocaThemeDraft, name: string): ThemeDefinition | null {
  const css = [CORNERS_CSS[draft.corners], FONT_CSS[draft.font]].filter(Boolean).join("\n");
  const oposto = draft.appearance === "dark" ? "light" : "dark";
  // The other mode is a full palette from its own canvas and accent, as the base one is derived.
  const outro =
    draft.other === undefined
      ? undefined
      : {
          ...createVividThemeColors(oposto, draft.other.canvas, draft.other.accent),
          ...(draft.other.text === null ? {} : { text: draft.other.text }),
        };
  const [theme] = publishedThemeDefinitions([
    {
      id: themeIdFromName(name),
      name: name.trim(),
      appearance: draft.appearance,
      canvas: draft.canvas,
      accent: draft.accent,
      ...(draft.text === null ? {} : { colors: { text: draft.text } }),
      ...(outro === undefined ? {} : { variants: { [oposto]: outro } }),
      ...(css ? { css } : {}),
    },
  ]);
  return theme ?? null;
}
