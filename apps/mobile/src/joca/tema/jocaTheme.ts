// Joca Studio (app de telemóvel): tema Joca tal e qual de `joca/theme/joca.json` (M-A6.1), pela via do
// Material You (variantes base do Uniwind + `ScopedVariables`), sem ficheiros gerados.
// O `generate-uniwind-themes.mts` carrega isto em Node puro: daí o `.ts` explícito no import de
// `lib/mobileTheme.ts` e o `with { type: "json" }` aqui.
import {
  getThemeColorsForAppearance,
  type ThemeAppearance,
  type ThemeColors,
  type ThemeDefinition,
} from "@t3tools/shared/themePalettes";

import jocaThemeSource from "../../../../../joca/theme/joca.json" with { type: "json" };

export const JOCA_THEME_ID = "joca";
export type JocaThemeId = typeof JOCA_THEME_ID;

// A tipagem obriga o JSON a trazer os 61 papéis de `ThemeColors`: falta um, falha o typecheck.
const baseColors: ThemeColors = jocaThemeSource.colors;
const lightVariant: ThemeColors = jocaThemeSource.variants.light;

export const JOCA_THEME: ThemeDefinition = {
  id: JOCA_THEME_ID,
  label: jocaThemeSource.name,
  appearance: jocaThemeSource.appearance === "light" ? "light" : "dark",
  colors: baseColors,
  variants: { light: lightVariant },
};

export function getJocaThemeColors(appearance: ThemeAppearance): ThemeColors {
  return getThemeColorsForAppearance(JOCA_THEME, appearance) ?? JOCA_THEME.colors;
}

// Dono (16 nov): no Joca escuro a cor-base dos cartões do T3 (`groupedCardColor`) passa a `surface`
// (#222222); compositor, vidro e borda derivam dela. O claro não muda; o `joca.json` não se toca.
export function jocaGroupedCard(
  themeId: string,
  appearance: ThemeAppearance,
  groupedCard: string,
): string {
  return themeId === JOCA_THEME_ID && appearance === "dark"
    ? getJocaThemeColors(appearance).surface
    : groupedCard;
}
