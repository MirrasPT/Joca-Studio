// D-PAINEL (dono, 2026-11-20): a app de secretária mostra menos. Sem «Pull requests» na barra de baixo
// nem na paleta; o painel do chat mostra por omissão só o computador e os limites do modelo; a escolha
// do checkout (atual, worktree nova, anterior) deixa de aparecer e fica o comportamento por omissão.
// Esconder, não apagar: a página dos PRs e os itens do painel continuam no T3 (clique direito no painel).

/** `true` enquanto os pull requests estiverem fora da barra de baixo e da paleta de comandos. */
export function jocaPullRequestsHidden(): boolean {
  return true;
}

/**
 * `true` enquanto as issues (novas no T3 de 20 nov) ficarem fora da barra de baixo, da paleta e do
 * atalho de reabrir: a barra do D-PAINEL continua Definições · Utilização · Arquivo. A página `/issues` fica.
 */
export function jocaIssuesHidden(): boolean {
  return true;
}

/** `true` enquanto a escolha do checkout estiver escondida no painel e no compositor. */
export function jocaWorkspaceChoiceHidden(): boolean {
  return true;
}

// Ids de `THREAD_DETAILS_ITEMS` (`components/chat/threadDetailsItems.ts`).
const THREAD_DETAILS_SHOWN: ReadonlySet<string> = new Set(["environment", "usage"]);

/**
 * Omissão do Joca para um item do painel do chat; `null` deixa a do T3. «Context window» segue a do
 * T3 (a flag antiga do Labs), para não esconder a quem a ligou.
 */
export function jocaThreadDetailsDefault(id: string): boolean | null {
  return id === "context" ? null : THREAD_DETAILS_SHOWN.has(id);
}
