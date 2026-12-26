// Joca Studio (M-INICIO): Pull requests e Issues fora da navegação (dono, 20 nov): a barra fica
// «Chats · Assistentes · Utilização · Definições», também no carril do tablet e nos atalhos (`enabledNavigationTabs`).
// Esconder, não apagar: os ecrãs ficam; para voltar, esta função devolve `false`.

/** `true` para um separador do T3 que o Joca Studio tira da navegação. */
export function jocaSeparadorEscondido(tab: string): boolean {
  return tab === "pullRequests" || tab === "issues";
}

// MOVEL-JOCA: o ícone «Arquivo» da barra Android é um atalho para Definições › Arquivo:
// «Chats · Assistentes · Utilização · Arquivo · Definições».
export const JOCA_SEPARADOR_ARQUIVO = "archive" as const;

export type JocaSeparadorExtra = typeof JOCA_SEPARADOR_ARQUIVO;

export function jocaSeparadoresDaBarra<T extends string>(
  tabs: readonly T[],
): Array<T | JocaSeparadorExtra> {
  const base: Array<T | JocaSeparadorExtra> = tabs.filter((tab) => tab !== JOCA_SEPARADOR_ARQUIVO);
  const definicoes = base.indexOf("settings" as T);
  base.splice(definicoes < 0 ? base.length : definicoes, 0, JOCA_SEPARADOR_ARQUIVO);
  return base;
}

export function jocaSeparadorSelecionado<T extends string>(
  selected: T,
  settingsPage: string | null,
): T | JocaSeparadorExtra {
  return selected === "settings" && settingsPage === "SettingsArchive"
    ? JOCA_SEPARADOR_ARQUIVO
    : selected;
}
