// Joca Studio T3 — o tema de origem do Joca. Os outros valores de origem vivem em `contracts/settings.ts`:
// é essa a origem que a linha, o grupo, o telemóvel e as outras máquinas leem.

// M7: o tema do Joca (`design.ts` regista o id do `joca.json`). O T3 guarda o tema fora das definições
// (`useTheme`) e o «Repor» põe-no em «system»; estas duas funções trocam «system» ↔ tema do Joca.
let jocaThemeId: string | null = null;

export function registerJocaDefaultTheme(themeId: string): void {
  jocaThemeId = themeId;
}

/**
 * M7: troca o tema do Joca por «system» e vice-versa (a troca desfaz-se a si própria). O «Repor» do T3
 * compara e repõe «system»; lido por aqui, o que ele vê como omissão é o tema do Joca.
 */
function jocaRestoreThemeId<T extends string>(theme: T): T {
  if (jocaThemeId === null) return theme;
  if (theme === jocaThemeId) return "system" as T;
  if (theme === "system") return jocaThemeId as T;
  return theme;
}

/** M7: o `useTheme()` do T3 visto pelo «Repor»: `theme` e `setTheme` passam pela troca acima. */
export function jocaRestoreTheme<U extends { theme: string; setTheme: (next: string) => boolean }>(
  theme: U,
): U {
  return {
    ...theme,
    theme: jocaRestoreThemeId(theme.theme),
    setTheme: (next: string) => theme.setTheme(jocaRestoreThemeId(next)),
  };
}
