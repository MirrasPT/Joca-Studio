import { Platform } from "react-native";
// JOCA: M-A6.2
import { JOCA_FONTS } from "../joca/fonts";

// JOCA: M-A6.2 — "joca" is Inter / JetBrains Mono, the default.
export type MobileFontId = "joca" | "system" | "dm-sans";
export type MobileMonoFontId = "joca" | "system" | "meslo";

export interface MobileFontFamilies {
  readonly regular: string;
  readonly medium: string;
  readonly semibold: string;
  readonly bold: string;
}

const SYSTEM_FAMILY = Platform.OS === "ios" ? "System" : "sans-serif";
// Android drops weights below 700 for system families, so semibold needs Roboto's named medium face.
const SYSTEM_SEMIBOLD_FAMILY = Platform.OS === "ios" ? "System" : "sans-serif-medium";
const SYSTEM_MONO_FAMILY = Platform.OS === "ios" ? "ui-monospace" : "monospace";

// A system family has one name for every weight, so text picks its weight with fontWeight;
// MesloLGS NF does too (app.config.ts maps its weights). Keep bundled names aligned with app.config.ts.
export const MOBILE_FONT_FAMILIES: Readonly<Record<MobileFontId, MobileFontFamilies>> = {
  // JOCA: M-A6.2
  joca: { ...JOCA_FONTS.sans, semibold: JOCA_FONTS.sans.bold },
  system: {
    regular: SYSTEM_FAMILY,
    medium: SYSTEM_FAMILY,
    semibold: SYSTEM_SEMIBOLD_FAMILY,
    bold: SYSTEM_FAMILY,
  },
  "dm-sans": {
    regular: "DMSans-Regular",
    medium: "DMSans-Medium",
    semibold: "DMSans-Bold",
    bold: "DMSans-Bold",
  },
};

export const MOBILE_MONO_FONT_FAMILIES: Readonly<Record<MobileMonoFontId, string>> = {
  // JOCA: M-A6.2
  joca: JOCA_FONTS.mono.regular,
  system: SYSTEM_MONO_FAMILY,
  meslo: "MesloLGS-NF-Regular",
};

// JOCA: M-A6.2
export const DEFAULT_MOBILE_FONT_ID: MobileFontId = "joca";
// JOCA: M-A6.2
export const DEFAULT_MOBILE_MONO_FONT_ID: MobileMonoFontId = "joca";

export function resolveMobileFontId(value: unknown): MobileFontId {
  // JOCA: M-A6.2
  return value === "joca" || value === "system" || value === "dm-sans"
    ? value
    : DEFAULT_MOBILE_FONT_ID;
}

export function resolveMobileMonoFontId(value: unknown): MobileMonoFontId {
  // JOCA: M-A6.2
  return value === "joca" || value === "system" || value === "meslo"
    ? value
    : DEFAULT_MOBILE_MONO_FONT_ID;
}

export function resolveFontFamilyVariables(
  fontId: MobileFontId,
  monoFontId: MobileMonoFontId,
): Record<string, string> {
  const families = MOBILE_FONT_FAMILIES[fontId];
  return {
    "--font-sans": families.regular,
    "--font-medium": families.medium,
    "--t3-font-semibold": families.semibold,
    "--font-bold": families.bold,
    "--font-mono": MOBILE_MONO_FONT_FAMILIES[monoFontId],
  };
}
