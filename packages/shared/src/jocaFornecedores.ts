/**
 * The only providers an assistant, its bots and its routines may run on: the ones whose every
 * change waits for the app's own rules. Any other, known or not, stays in the person's own chats.
 */
const DOS_ASSISTENTES: ReadonlySet<string> = new Set([
  "claudeAgent",
  "codex",
  "opencode",
  "antigravity",
]);

export const serveParaAssistentes = (driver: string): boolean => DOS_ASSISTENTES.has(driver);

/** What the server answers, in the turn that did not run and to whoever tried to choose it. */
export const FORNECEDOR_FORA_DOS_ASSISTENTES =
  "This model doesn't work in assistants yet. Choose another one to continue.";
