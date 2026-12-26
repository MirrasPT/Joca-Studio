// M-B3: a marca visível é «JOCA STUDIO», sem «T3» (dono, 2026-11-16). Os desenhos do T3 ficam no código,
// desligados. M-B3.13: o desenho é o do design system JOCA v1 (lockup e olho em `JocaStudioLockup.tsx`
// e `JocaSimbolo.tsx`); o nome em maiúsculas é o do produto (decisões do pacote da marca).

export const JOCA_STUDIO_NAME = "JOCA STUDIO";

/** `true` enquanto os desenhos da marca T3 estiverem fora da app. */
export function jocaT3BrandHidden(): boolean {
  return true;
}

// M-B3.13: nomes neutros para os dois temas do T3 que diziam «T3» como produto (POR APROVAR).
export const JOCA_T3_THEME_LABELS: Readonly<Record<string, string>> = {
  "t3-code": "Graphite",
  "t3-chat": "Orchid",
};
