// Joca Studio: contrato único dos nomes da letra do Joca (M-A6.2): Inter, JetBrains Mono, Playfair.
// Nomes PostScript lidos dos TTF de `@expo-google-fonts/*` com `fc-scan` (2026-11-16), não supostos;
// no Android o `expo-font` regista a família com o mesmo nome (como a DM Sans do T3).
// Lido por `app.config.ts` e `src/lib/fontFamilies.ts`; `src/joca/joca.css` repete-os à mão.

const FONT_PACKAGES = "@expo-google-fonts";

export const JOCA_FONTS = {
  sans: {
    regular: "Inter-Regular",
    medium: "Inter-Medium",
    bold: "Inter-Bold",
    extrabold: "Inter-ExtraBold",
  },
  mono: {
    regular: "JetBrainsMono-Regular",
    medium: "JetBrainsMono-Medium",
  },
  display: {
    regular: "PlayfairDisplay-Regular",
    medium: "PlayfairDisplay-Medium",
    semibold: "PlayfairDisplay-SemiBold",
  },
} as const;

/** Ficheiros embutidos no binário pelo plugin `expo-font` (família = nome PostScript). */
export const JOCA_FONT_FILES = [
  {
    family: JOCA_FONTS.sans.regular,
    weight: 400,
    path: `${FONT_PACKAGES}/inter/400Regular/Inter_400Regular.ttf`,
  },
  {
    family: JOCA_FONTS.sans.medium,
    weight: 500,
    path: `${FONT_PACKAGES}/inter/500Medium/Inter_500Medium.ttf`,
  },
  {
    family: JOCA_FONTS.sans.bold,
    weight: 700,
    path: `${FONT_PACKAGES}/inter/700Bold/Inter_700Bold.ttf`,
  },
  {
    family: JOCA_FONTS.sans.extrabold,
    weight: 800,
    path: `${FONT_PACKAGES}/inter/800ExtraBold/Inter_800ExtraBold.ttf`,
  },
  {
    family: JOCA_FONTS.mono.regular,
    weight: 400,
    path: `${FONT_PACKAGES}/jetbrains-mono/400Regular/JetBrainsMono_400Regular.ttf`,
  },
  {
    family: JOCA_FONTS.mono.medium,
    weight: 500,
    path: `${FONT_PACKAGES}/jetbrains-mono/500Medium/JetBrainsMono_500Medium.ttf`,
  },
  {
    family: JOCA_FONTS.display.regular,
    weight: 400,
    path: `${FONT_PACKAGES}/playfair-display/400Regular/PlayfairDisplay_400Regular.ttf`,
  },
  {
    family: JOCA_FONTS.display.medium,
    weight: 500,
    path: `${FONT_PACKAGES}/playfair-display/500Medium/PlayfairDisplay_500Medium.ttf`,
  },
  {
    family: JOCA_FONTS.display.semibold,
    weight: 600,
    path: `${FONT_PACKAGES}/playfair-display/600SemiBold/PlayfairDisplay_600SemiBold.ttf`,
  },
] as const;
