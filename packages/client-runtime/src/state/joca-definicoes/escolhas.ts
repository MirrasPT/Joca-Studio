import type { JocaPortableClientKey } from "@t3tools/contracts";

import { JOCA_SETTINGS_CATALOG } from "./catalogo.ts";
import type { JocaSettingsText } from "./tipos.ts";

const text = (en: string, pt: string): JocaSettingsText => ({ en, pt });

const PORTABLE_NAMES: Readonly<Record<JocaPortableClientKey, JocaSettingsText>> = {
  appearanceContrast: text("Contrast", "Contraste"),
  browserSearchEngine: text("Search engine", "Motor de pesquisa"),
  chatWidth: text("Chat width", "Largura do chat"),
  composerRichTextEnabled: text("Rich text composer", "Caixa de texto formatado"),
  confirmTerminalClose: text("Terminal close confirmation", "Confirmar ao fechar o terminal"),
  confirmThreadArchive: text("Archive confirmation", "Confirmar ao arquivar"),
  confirmThreadDelete: text("Delete confirmation", "Confirmar ao apagar"),
  confirmThreadUnpin: text("Unpin confirmation", "Confirmar ao desafixar"),
  diffColorScheme: text("Diff colors", "Cores das alterações"),
  diffFilesCollapsed: text("Default diff file state", "Ficheiros alterados fechados"),
  diffIgnoreWhitespace: text("Diff whitespace changes", "Ignorar mudanças de espaços"),
  diffLayout: text("Diff layout", "Disposição das alterações"),
  effortDisplay: text("Effort display", "Como se vê o esforço"),
  followUpBehavior: text("Follow-up behavior", "Mensagens durante uma resposta"),
  fontFamilyCode: text("Code font", "Letra do código"),
  fontFamilyComposer: text("Prompt font", "Letra da caixa de texto"),
  fontFamilySans: text("Interface font", "Letra da app"),
  fontFamilyTerminal: text("Terminal font", "Letra do terminal"),
  language: text("Language", "Língua"),
  mathRenderingEnabled: text("Render math", "Desenhar fórmulas"),
  notificationsOnlyWhenNeeded: text(
    "Only when a thread needs you",
    "Avisar só quando um chat precisa de ti",
  ),
  openThreadsAtLastUserMessage: text(
    "Open threads at your last message",
    "Abrir os chats na tua última mensagem",
  ),
  screenReaderAnnouncements: text("Screen reader announcements", "Avisos do leitor de ecrã"),
  sendShortcut: text("Send shortcut", "Atalho para enviar"),
  showSkillsInSlashMenu: text("Show skills in slash menu", "Mostrar skills no menu da barra"),
  sidebarProjectSortOrder: text("Project order", "Ordem dos projetos"),
  sidebarThreadGroupTint: text("Thread group colors", "Cores dos grupos de chats"),
  sidebarThreadSortOrder: text("Thread order", "Ordem dos chats"),
  speechCorrectionWord: text("Correction word", "Palavra para corrigir"),
  speechCustomWords: text("Dictionary", "Dicionário"),
  speechLanguage: text("Transcription language", "Língua do ditado"),
  speechPostProcessingPrompt: text("Cleanup instructions", "Instruções de limpeza"),
  speechRemoveFillerWords: text("Remove filler words", "Tirar palavras de enchimento"),
  speechSilenceFiltering: text("Silence filtering", "Ignorar silêncios"),
  speechTranslateToEnglish: text("Translate to English", "Traduzir para inglês"),
  timestampFormat: text("Time format", "Formato das horas"),
  toolCallVisibility: text("Tool calls in chat", "Ações das ferramentas no chat"),
  usageLimitsShowUsed: text("Show usage consumed", "Mostrar o que já gastaste"),
  wordWrap: text("Word wrap", "Quebrar linhas"),
};

const NAMES: ReadonlyMap<string, JocaSettingsText> = new Map([
  ...Object.entries(PORTABLE_NAMES),
  ...JOCA_SETTINGS_CATALOG.flatMap(({ options }) =>
    options.map(({ key, title }) => [key, title] as const),
  ),
]);

const WORDS: Readonly<Record<string, JocaSettingsText>> = {
  system: text("Same as the device", "Igual ao aparelho"),
  en: text("English", "Inglês"),
  "pt-PT": text("Portuguese", "Português"),
  "pt-BR": text("Portuguese (Brazil)", "Português (Brasil)"),
  auto: text("Automatic", "Automático"),
  button: text("With a button", "Com um botão"),
  off: text("Off", "Desligado"),
  fast: text("Fast model", "Modelo rápido"),
  new: text("Only new ones", "Só as novas"),
  all: text("All", "Todas"),
  none: text("None", "Nenhuma"),
  short: text("Short", "Curtas"),
  long: text("Longer", "Mais completas"),
  local: text("On this computer", "Neste computador"),
  online: text("Online", "Pela internet"),
  "gemini-if-connected": text("Gemini, if connected", "Gemini, se estiver ligado"),
  duckduckgo: text("DuckDuckGo", "DuckDuckGo"),
  google: text("Google", "Google"),
  bing: text("Bing", "Bing"),
  brave: text("Brave", "Brave"),
  kagi: text("Kagi", "Kagi"),
  ecosia: text("Ecosia", "Ecosia"),
  comfortable: text("Comfortable", "Confortável"),
  wide: text("Wide", "Largo"),
  full: text("Full width", "Largura toda"),
  "red-green": text("Red and green", "Vermelho e verde"),
  "blue-orange": text("Blue and orange", "Azul e laranja"),
  stacked: text("Stacked", "Por baixo"),
  split: text("Side by side", "Lado a lado"),
  label: text("Name", "Nome"),
  bars: text("Bars", "Barras"),
  queue: text("Wait for the turn to end", "Esperar que a resposta acabe"),
  steer: text("Send right away", "Enviar logo"),
  enter: text("Enter", "Enter"),
  "mod-enter": text("Ctrl or Cmd with Enter", "Ctrl ou Cmd com Enter"),
  "mod-enter-multiline": text(
    "Enter, or Ctrl or Cmd with Enter in long text",
    "Enter, ou Ctrl ou Cmd com Enter em textos longos",
  ),
  updated_at: text("Last activity", "Última atividade"),
  created_at: text("Creation date", "Data de criação"),
  manual: text("By hand", "À mão"),
  alphabetical: text("Alphabetical", "Alfabética"),
  working: text("Working first", "A trabalhar primeiro"),
  status: text("Status only", "Só o estado"),
  messages: text("Messages too", "Também as mensagens"),
  everything: text("Everything", "Tudo"),
  locale: text("Same as the system", "Igual ao sistema"),
  "12-hour": text("12 hours", "12 horas"),
  "24-hour": text("24 hours", "24 horas"),
  showAll: text("Show all", "Mostrar todas"),
  hideSuccessful: text("Hide the ones that worked", "Esconder as que correram bem"),
  hideAll: text("Hide all", "Esconder todas"),
  zen: text("Zen", "Zen"),
};

const LONGEST_VALUE = 60;

/** What a choice is called, for messages that name it away from its own row. */
export const personChoiceName = (key: string): JocaSettingsText => NAMES.get(key) ?? text(key, key);

/** What was chosen, short enough to compare two at a glance. */
export function personChoiceValue(key: string, value: unknown): JocaSettingsText {
  if (typeof value === "boolean") return value ? text("On", "Ligado") : text("Off", "Desligado");
  if (value === null || value === "") return text("Nothing chosen", "Nada escolhido");
  if (typeof value === "number") return text(String(value), String(value));
  if (typeof value === "string") {
    // The person's own words may match one of ours: only choices from a list are translated.
    const own =
      key.startsWith("fontFamily") ||
      key === "speechPostProcessingPrompt" ||
      key === "jocaTranslatorInstructions";
    const known = own || key === "speechCorrectionWord" ? undefined : WORDS[value];
    if (known !== undefined) return known;
    const short = value.length > LONGEST_VALUE ? `${value.slice(0, LONGEST_VALUE)}…` : value;
    return text(short, short);
  }
  if (typeof value === "object" && "model" in value && typeof value.model === "string")
    return text(value.model, value.model);
  if (
    typeof value === "object" &&
    "minorUnits" in value &&
    typeof value.minorUnits === "number" &&
    "currency" in value
  ) {
    const amount = `${value.minorUnits / 100} ${String(value.currency)}`;
    return text(amount, amount);
  }
  return text("Another choice", "Outra escolha");
}
