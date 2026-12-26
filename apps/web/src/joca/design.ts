// Joca Studio T3 — frente «design» (A6): cor, letra e forma do Joca, sem editar ficheiros do T3.
// A cor vive em `joca/theme/joca.json`; a forma, a letra e a casca em `./design.css` (só com o tema escolhido).
import * as Schema from "effect/Schema";

import jocaThemeSource from "../../../../joca/theme/joca.json?raw";
import { getLocalStorageItem, setLocalStorageItem } from "../hooks/useLocalStorage";
import { registerJocaDefaultTheme } from "./defaults";
import "./fonts/fonts.css";
// A6.4: forma, letra e casca do Joca, só com o tema «Joca» escolhido (`html[data-theme-id="joca"]`).
import "./design.css";

const THEME_SELECTED_KEY = "joca:defaults:design-theme-v1";
const THEME_SHIPPED_KEY = "joca:theme:shipped";

// A6.1/A6.3: o tema fica instalado como tema próprio e é escolhido UMA vez; o modo claro/escuro/sistema
// continua a ser do utilizador. Uma versão nova do joca.json substitui a instalada.
// Imports tardios: `useTheme` aplica o tema ao ser carregado e não pode correr antes de a página existir.
async function syncJocaTheme(): Promise<void> {
  try {
    const { refreshTheme, setTheme } = await import("../hooks/useTheme");
    const { getCustomThemes, installCustomTheme, parseThemeFile, updateCustomTheme } =
      await import("../themePalette");
    const theme = parseThemeFile(JSON.parse(jocaThemeSource));
    if (!getCustomThemes().some((existing) => existing.id === theme.id)) {
      installCustomTheme(theme);
    } else if (getLocalStorageItem(THEME_SHIPPED_KEY, Schema.String) !== jocaThemeSource) {
      updateCustomTheme(theme);
      refreshTheme();
    }
    setLocalStorageItem(THEME_SHIPPED_KEY, jocaThemeSource, Schema.String);
    if (getLocalStorageItem(THEME_SELECTED_KEY, Schema.Boolean)) return;
    if (setTheme(theme.id)) setLocalStorageItem(THEME_SELECTED_KEY, true, Schema.Boolean);
  } catch {
    // Biblioteca de temas ilegível ou sem armazenamento: fica o tema do T3 e tenta no próximo arranque.
  }
}

// M7: o «Repor predefinições» volta a este tema (não ao «system» do T3).
registerJocaDefaultTheme(String(JSON.parse(jocaThemeSource).id));

void syncJocaTheme();
