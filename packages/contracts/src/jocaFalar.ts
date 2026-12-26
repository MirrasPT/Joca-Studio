/**
 * What an agent may change when the person asks in a chat: a closed list of choices that can be
 * undone. Nothing here gives access, records, sends to a new place, pays or lowers a protection.
 */
import * as Schema from "effect/Schema";

import { JOCA_SETTING_ORIGINS } from "./jocaOrigem.ts";
import type { JocaPersonKey } from "./jocaPreferencias.ts";

const JOCA_TALK_SETTINGS = {
  appearanceContrast: "Contrast of the interface colors",
  browserSearchEngine: "Search engine of the built-in browser",
  chatWidth: "Width of the chat column",
  composerRichTextEnabled: "Show formatting while writing a message",
  diffColorScheme: "Colors for added and removed lines",
  diffFilesCollapsed: "Start with the files of a diff folded",
  diffIgnoreWhitespace: "Hide changes that are only spaces",
  diffLayout: "Diffs side by side or stacked",
  effortDisplay: "Reasoning effort as a word or as bars",
  followUpBehavior: "A message sent while the agent works: wait its turn or steer it now",
  fontFamilyCode: "Font for code; empty is the computer's own",
  fontFamilyComposer: "Font for the message box; empty is the default",
  fontFamilySans: "Font for the interface; empty is the computer's own",
  fontFamilyTerminal: "Font for the terminal; empty is the default",
  language: "Language of the app: a locale code or system",
  mathRenderingEnabled: "Show formulas typeset",
  notificationsOnlyWhenNeeded: "Notify only when an answer is needed",
  openThreadsAtLastUserMessage: "Open a chat at your last message",
  screenReaderAnnouncements: "What a screen reader hears in the open chat",
  sendShortcut: "Key that sends a message",
  showSkillsInSlashMenu: "List skills in the / menu",
  sidebarProjectSortOrder: "Order of projects in the sidebar",
  sidebarThreadGroupTint: "Tint groups of chats in the sidebar",
  sidebarThreadSortOrder: "Order of chats in the sidebar",
  speechCorrectionWord: "Word that corrects what was just dictated",
  speechCustomWords:
    'Dictation dictionary: names and words to get right, as [{ "term": "Joca", "aliases": ["Jóca"] }]',
  speechLanguage: "Language of dictation: a code or auto",
  speechPostProcessingPrompt: "Instructions for cleaning dictated text",
  speechRemoveFillerWords: "Drop filler words from dictation",
  speechSilenceFiltering: "Skip silence in dictation",
  speechTranslateToEnglish: "Dictation comes out in English",
  timestampFormat: "Clock format",
  toolCallVisibility: "How much of the agent's steps a chat shows",
  usageLimitsShowUsed: "Usage limits as used instead of left",
  wordWrap: "Wrap long lines of code",
  jocaMobileTranscriber: "Machine that transcribes audio from the phone",
  jocaCleanupEnabled: "Clean dictated text",
  jocaCleanupModel: "Model that cleans dictated text",
  jocaTranslatorMode: "When requests are translated",
  jocaTranslatorModel: "Model that translates requests",
  jocaTranslatorExplanations: "Which terms the translator explains",
  jocaQuietHours: 'Hours with no sound or pop-up, as { "start": "23:00", "end": "08:00" }',
  jocaMutedProjects: "Projects that do not notify",
  jocaMutedAssistants: "Assistants that do not notify",
} as const satisfies Partial<Record<JocaPersonKey, string>>;

/**
 * The pieces already in the app. The catalog test asks for a key here once its area registers it;
 * until then an agent is told the choice does not exist yet.
 */
export const JOCA_BUILT_ORIGIN_KEYS: ReadonlyArray<keyof typeof JOCA_SETTING_ORIGINS> = [
  "jocaCloseAction",
  "jocaFastModel",
  "jocaGlobalVoiceShortcut",
  "jocaMonthlyBudget",
  "jocaVoiceHistoryDays",
  "jocaVoiceHistoryLimitMb",
  "jocaMutedAssistants",
  "jocaMutedProjects",
  "jocaQuietExceptions",
  "jocaQuietHours",
  "jocaScreenMarkShortcut",
  "jocaScreenPreparation",
  "jocaScreenRecordShortcut",
  "jocaTranslatorExplanations",
  "jocaTranslatorMode",
  "jocaTranslatorModel",
];

const isBuilt = (key: string) =>
  !Object.hasOwn(JOCA_SETTING_ORIGINS, key) ||
  (JOCA_BUILT_ORIGIN_KEYS as ReadonlyArray<string>).includes(key);

/** The dictation shortcut lives in this machine's keyboard shortcuts, not with the person. */
export const JOCA_TALK_VOICE_SHORTCUT = "voiceShortcut";
/** Lives in the app on this machine, which is asked for it and says what the computer registered. */
export const JOCA_TALK_GLOBAL_VOICE_SHORTCUT = "voiceShortcutInAnyProgram";

export const JOCA_TALK_ENTRIES: ReadonlyArray<readonly [key: string, about: string]> = [
  ...Object.entries(JOCA_TALK_SETTINGS).filter(([key]) => isBuilt(key)),
  [
    JOCA_TALK_VOICE_SHORTCUT,
    "Keys that start dictation inside the app, like mod+shift+d. Not the ones for other programs",
  ],
  [
    JOCA_TALK_GLOBAL_VOICE_SHORTCUT,
    "Keys that start dictation from any program on this computer, like ctrl+space. Not the ones inside the app",
  ],
];

const JocaTalkSetting = Schema.Struct({
  key: Schema.String,
  about: Schema.String,
  value: Schema.Unknown,
  default: Schema.Unknown,
  /** Why the value cannot be known now. */
  problem: Schema.optionalKey(Schema.String),
});

export const JocaSettingsReadInput = Schema.Struct({
  query: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(200))),
});
export const JocaSettingsReadResult = Schema.Struct({ settings: Schema.Array(JocaTalkSetting) });

export const JocaSettingsUpdateInput = Schema.Struct({
  changes: Schema.Array(Schema.Struct({ key: Schema.String, value: Schema.Unknown })).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(20),
  ),
});
export const JocaSettingsUpdateResult = Schema.Struct({
  changed: Schema.Array(
    Schema.Struct({
      key: Schema.String,
      about: Schema.String,
      before: Schema.Unknown,
      after: Schema.Unknown,
      /** Set when nothing changed, such as keys another program has. `after` is what works now. */
      problem: Schema.optionalKey(Schema.String),
      /** Other actions on the same keys. */
      conflicts: Schema.optionalKey(Schema.Array(Schema.String)),
    }),
  ),
});
