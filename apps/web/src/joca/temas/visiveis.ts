// Joca Studio — U8: a biblioteca de temas mostra o Joca primeiro e só cinco temas do T3.
// Os outros continuam no código do T3 e escolhíveis: quem já usa um vê-o enquanto o tiver escolhido.
// Para voltar a mostrar um tema do T3, junta o id dele a `JOCA_VISIBLE_T3_THEME_IDS`.
import { BUILT_IN_THEME_IDS } from "@t3tools/shared/themePalettes";

export const JOCA_THEME_ID = "joca";

// O cartão padrão do T3 («Graphite», `STANDARD_THEME_CARDS`): na biblioteca o dono dele é `null`.
const STANDARD_THEME_ID = "default";

const T3_THEME_IDS: ReadonlySet<string> = new Set([STANDARD_THEME_ID, ...BUILT_IN_THEME_IDS]);

// Os cinco mais distintos entre si e do Joca (acento OKLCH h 35°; matizes de `themePalettes.ts`):
// Graphite (neutro, acento h 264°), Orchid (rosa, h 1–4°), Grove (verde, h 157°), Ocean (azul
// tingido, h 241–247°), Iris (violeta, h 294°). Sai o Ember (laranja, h 45–52°), colado ao Joca.
const JOCA_VISIBLE_T3_THEME_IDS: ReadonlySet<string> = new Set([
  STANDARD_THEME_ID,
  "t3-chat",
  "grove",
  "ocean",
  "iris",
]);

/** `chosenIds`: o tema de cada metade (claro, escuro); `null` é o padrão do T3. */
export function isJocaThemeShown(
  id: string | null,
  chosenIds: ReadonlyArray<string | null>,
): boolean {
  const key = id ?? STANDARD_THEME_ID;
  return !T3_THEME_IDS.has(key) || JOCA_VISIBLE_T3_THEME_IDS.has(key) || chosenIds.includes(id);
}

/** O Joca à cabeça; os outros mantêm a ordem. */
export function jocaThemeFirst<T extends { readonly id: string | null }>(
  themes: ReadonlyArray<T>,
): ReadonlyArray<T> {
  return [
    ...themes.filter((theme) => theme.id === JOCA_THEME_ID),
    ...themes.filter((theme) => theme.id !== JOCA_THEME_ID),
  ];
}
