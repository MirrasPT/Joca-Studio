/**
 * What an agent may change when the person asks in a chat: a closed list of choices that can be
 * undone. Nothing here gives access, records, sends to a new place, pays or lowers a protection.
 */
import * as Schema from "effect/Schema";

import { JOCA_SETTING_ORIGINS } from "./jocaOrigem.ts";
import type { JocaPersonKey } from "./jocaPreferencias.ts";
import { ServerSettingsPatch, type ServerSettings } from "./settings.ts";

const JOCA_TALK_SETTINGS = {
  appearanceContrast: "Contrast of the interface colors",
  browserSearchEngine: "Search engine of the built-in browser",
  chatWidth: "Width of the chat column",
  confirmThreadArchive: "Ask before archiving a chat",
  confirmThreadUnpin: "Ask before unpinning a chat",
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
  jocaFastModel:
    'Fast model for small background tasks, as { "instanceId": "claudeAgent", "model": "..." }; null picks one',
  jocaCleanupEnabled: "Clean dictated text",
  jocaCleanupModel: "Model that cleans dictated text",
  jocaTranslatorMode: "When requests are translated",
  jocaTranslatorModel: "Model that translates requests",
  jocaTranslatorExplanations: "Which terms the translator explains",
  jocaTranslatorDetail: "How long the translator's explanations are",
  jocaTranslatorInstructions:
    "How the translator should put requests and explain them, in free text",
  jocaTranslatorTerms:
    'The user\'s own vocabulary for the translator, as [{ "said": "the little dot", "term": "badge", "meaning": "optional, in plain words" }]',
  jocaQuietHours: 'Hours with no sound or pop-up, as { "start": "23:00", "end": "08:00" }',
  jocaMutedProjects: "Projects that do not notify",
  jocaMutedAssistants: "Assistants that do not notify",
} as const satisfies Partial<Record<JocaPersonKey, string>>;

/**
 * The same, for what belongs to one machine. What stays out, and changes only in Settings: access,
 * accounts and keys, what an agent may use, what deletes data or sends it out, and spending limits.
 */
const JOCA_TALK_MACHINE_SETTINGS = {
  autoResumeLimitedThreads: "Resume chats stopped by a usage limit once it resets",
  autoUpdateProviders: "Update the agents' programs by themselves",
  backgroundCompactionEnabled: "Summarize long chats in the background",
  branchNameInstructions: "Instructions for naming branches",
  branchNamePrefix: "Prefix of new branches",
  branchNamingMode: "How new branches are named",
  continueThreadsAfterServerUpdate: "Go on with running chats after the app updates",
  defaultAutoPull: "Keep projects up to date with their repository",
  defaultModelSelection:
    'Model of new chats, as { "instanceId": "claudeAgent", "model": "..." } from orchestrator_capabilities; null uses the last one',
  fallbackModelSelection: "Model that takes over when the chosen one reaches its limit",
  fastWorktreeCheckout: "Faster creation of separate work folders",
  idleCompaction: "When chats left idle are summarized",
  jocaDefaultProjectsDir: "Folder where new projects are created; null is where the others are",
  jocaMemoryReviewEvery: "Review memory every how many messages; 0 is never",
  jocaProactivity: "When assistants act by themselves, and how often",
  jocaPronuncias: "How the voice says names and words",
  keepAwakeWhileAgentsWork: "Keep the computer awake while agents work",
  promptSuggestionsEnabled: "Suggest the next message",
  pullRequestMergeMethod: "How pull requests are merged",
  removeAgentCreditsOnMerge: "Take the agents' signature out when merging",
  responseStreamingMode: "How an answer appears while it is written",
  reviewGuideInstructions: "Instructions for review guides",
  reviewGuideModelSelection: "Model that writes review guides",
  reviewGuidesEnabled: "Write guides for reviewing pull requests",
  sourceControlWriterModelSelection: "Model that writes commits and pull requests",
  textGenerationModelSelection: "Model that writes titles and other short texts",
  threadGroupsEnabled: "Group chats in the sidebar",
  threadTitleInstructions: "Instructions for chat titles",
  workflowsEnabled: "Offer workflows",
  worktreeSubmodules: "Submodules in separate work folders",
} as const satisfies Partial<Record<keyof ServerSettingsPatch & keyof ServerSettings, string>>;
export type JocaTalkMachineKey = keyof typeof JOCA_TALK_MACHINE_SETTINGS;

export const JOCA_TALK_MACHINE_ENTRIES = Object.entries(
  JOCA_TALK_MACHINE_SETTINGS,
) as ReadonlyArray<readonly [key: JocaTalkMachineKey, about: string]>;
export const isJocaTalkMachineKey = (key: string): key is JocaTalkMachineKey =>
  Object.hasOwn(JOCA_TALK_MACHINE_SETTINGS, key);

const decodeMachinePatch = Schema.decodeUnknownResult(ServerSettingsPatch);
export const decodeJocaTalkMachineValue = (key: JocaTalkMachineKey, value: unknown) =>
  decodeMachinePatch({ [key]: value });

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
  "jocaTranslatorDetail",
  "jocaTranslatorExplanations",
  "jocaTranslatorInstructions",
  "jocaTranslatorMode",
  "jocaTranslatorModel",
  "jocaTranslatorTerms",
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
  /** The setting is of this machine; without it, the choice follows the person to all of them. */
  thisMachineOnly: Schema.optionalKey(Schema.Boolean),
  /** Why the value cannot be known now. */
  problem: Schema.optionalKey(Schema.String),
});

export const JocaSettingsReadInput = Schema.Struct({
  query: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(200))),
});
export const JocaSettingsReadResult = Schema.Struct({ settings: Schema.Array(JocaTalkSetting) });

export const JocaSettingsUpdateInput = Schema.Struct({
  changes: Schema.Array(
    Schema.Struct({
      key: Schema.String,
      value: Schema.optionalKey(Schema.Unknown),
      add: Schema.optionalKey(Schema.Array(Schema.Unknown)),
      remove: Schema.optionalKey(Schema.Array(Schema.String)),
    }),
  ).check(Schema.isMinLength(1), Schema.isMaxLength(20)),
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
