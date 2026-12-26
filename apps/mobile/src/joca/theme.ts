// Joca Studio (app de telemóvel): tema Joca. Dono: frente «tema» (M-A6.1).
// O tema `joca` regista-se em `lib/mobileTheme.ts` (lido de `tema/jocaTheme.ts`); aqui escolhe-se por
// omissão, como o `applyJocaDefaultsOnce` do desktop: só enquanto o utilizador nunca escolheu tema
// (nenhuma chave de tema gravada = omissão do T3). Depois de gravado, a escolha é dele e não se repete.
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { AsyncResult } from "effect/reactivity";

import { createMobileThemePairPatch } from "../lib/mobileTheme";
import type { Preferences } from "../persistence/mobile-preferences";
import { appAtomRegistry } from "../state/atom-registry";
import { mobilePreferencesAtom, saveMobilePreferences } from "../state/preferences";
import { JOCA_THEME_ID } from "./tema/jocaTheme";

function stillOnT3DefaultTheme(preferences: Preferences): boolean {
  return (
    preferences.themeId === undefined &&
    preferences.lightThemeId === undefined &&
    preferences.darkThemeId === undefined
  );
}

export function startJocaTheme(): void {
  let settled = false;
  let unsubscribe: (() => void) | undefined;
  unsubscribe = appAtomRegistry.subscribe(
    mobilePreferencesAtom,
    (result) => {
      // Só decide com as preferências lidas do disco: antes disso, «sem tema» não quer dizer nada.
      if (settled || !AsyncResult.isSuccess(result)) return;
      settled = true;
      unsubscribe?.();
      if (!stillOnT3DefaultTheme(result.value)) return;
      // Fora da notificação do registo. O `transform` volta a decidir sobre o que está gravado, dentro do
      // trinco das preferências; falhando a gravação, nada fica escrito e tenta de novo no arranque seguinte.
      queueMicrotask(
        () =>
          void runAtomCommand(appAtomRegistry, saveMobilePreferences, {
            transform: (current: Preferences) =>
              stillOnT3DefaultTheme(current) ? createMobileThemePairPatch(JOCA_THEME_ID) : {},
          }),
      );
    },
    { immediate: true },
  );
  if (settled) unsubscribe();
}
