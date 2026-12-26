import type { JocaSettingsGroupId } from "@t3tools/client-runtime/state/joca-definicoes";
import { DEFAULT_THREAD_SWIPES } from "@t3tools/client-runtime/state/thread-list";
import { DEFAULT_READ_ALOUD_SETTINGS, jocaPersonSetting } from "@t3tools/contracts";
import * as Equal from "effect/Equal";
import { msg } from "gt-react-native";

import { DEFAULT_COMPOSER_ENTER_BEHAVIOR } from "../../lib/composerEnterBehavior";
import type { Preferences } from "../../persistence/mobile-preferences";

export interface PhoneRestoreRow {
  readonly group: JocaSettingsGroupId;
  readonly label: string;
  /** Each key with the value it ships with; not saved on this phone counts as that value. */
  readonly keys: Partial<Record<keyof Preferences, unknown>>;
}

const personDefault = (key: string) => jocaPersonSetting(key)?.defaultValue;

/** This phone's own choices, by group. Crash reports stay out: restoring never turns sending on. */
export const PHONE_RESTORE_ROWS: ReadonlyArray<PhoneRestoreRow> = [
  { group: "general", label: msg("Language"), keys: { language: personDefault("language") } },
  {
    group: "general",
    label: msg("Theme"),
    keys: {
      themeId: undefined,
      lightThemeId: undefined,
      darkThemeId: undefined,
      themeMode: "system",
      androidNavigationStyle: undefined,
    },
  },
  {
    group: "general",
    label: msg("Text size and font"),
    keys: {
      baseFontSize: undefined,
      fontId: undefined,
      monoFontId: undefined,
      terminalFontSize: null,
      markdownFontSize: undefined,
      codeFontSize: null,
      codeWordBreak: undefined,
    },
  },
  {
    group: "general",
    label: msg("Usage limits"),
    keys: { usageLimitsShowUsed: personDefault("usageLimitsShowUsed") },
  },
  {
    group: "general",
    label: msg("Math"),
    keys: { mathRenderingEnabled: personDefault("mathRenderingEnabled") },
  },
  {
    group: "general",
    label: msg("Tool calls in chat"),
    keys: { toolCallVisibility: personDefault("toolCallVisibility") },
  },
  {
    group: "general",
    label: msg("Thread rows"),
    keys: {
      threadSwipes: DEFAULT_THREAD_SWIPES,
      threadRowLayout: undefined,
      sidebarThreadGroupTint: personDefault("sidebarThreadGroupTint"),
    },
  },
  {
    group: "general",
    label: msg("Navigation tabs"),
    keys: { navigationTabOrder: undefined, hiddenNavigationTabs: undefined },
  },
  {
    group: "general",
    label: msg("Keyboard"),
    keys: { composerEnterBehavior: DEFAULT_COMPOSER_ENTER_BEHAVIOR },
  },
  {
    group: "chats",
    label: msg("While the agent is running"),
    keys: { followUpBehavior: personDefault("followUpBehavior") },
  },
  {
    group: "chats",
    label: msg("Open threads at your last message"),
    keys: { openThreadsAtLastUserMessage: personDefault("openThreadsAtLastUserMessage") },
  },
  {
    group: "chats",
    label: msg("Resize image attachments"),
    keys: { resizeImageAttachments: true },
  },
  { group: "chats", label: msg("Streaming haptics"), keys: { streamingHapticsEnabled: false } },
  {
    group: "chats",
    label: msg("Project grouping"),
    keys: { projectGroupingMode: "repository", projectGroupingEnabled: true },
  },
  { group: "chats", label: msg("Working section"), keys: { workingShelfEnabled: true } },
  { group: "chats", label: msg("New threads"), keys: { useLastProjectForNewThreads: true } },
  { group: "voice", label: msg("Dictation"), keys: { dictationEnabled: true } },
  { group: "voice", label: msg("Raw audio"), keys: { rawAudioEnabled: false } },
  { group: "voice", label: msg("Microphone"), keys: { microphones: undefined } },
  { group: "voice", label: msg("Read aloud"), keys: { readAloud: DEFAULT_READ_ALOUD_SETTINGS } },
  {
    group: "voice",
    label: msg("Pause audio while dictating"),
    keys: { jocaVoicePauseMedia: true },
  },
  {
    group: "notifications",
    label: msg("Only when a thread needs you"),
    keys: { notificationsOnlyWhenNeeded: personDefault("notificationsOnlyWhenNeeded") },
  },
  { group: "notifications", label: msg("Live Activities"), keys: { liveActivitiesEnabled: true } },
  { group: "advanced", label: msg("Boring sidebar"), keys: { boringSidebarEnabled: false } },
];

export function changedPhoneRows(
  group: JocaSettingsGroupId,
  preferences: Preferences,
): ReadonlyArray<PhoneRestoreRow> {
  return PHONE_RESTORE_ROWS.filter(
    (row) =>
      row.group === group &&
      Object.entries(row.keys).some(([key, shipped]) => {
        const value = preferences[key as keyof Preferences];
        return value !== undefined && !Equal.equals(value, shipped);
      }),
  );
}

/** Forgets the choices, so each one goes back to how the app ships. */
export function phoneRestorePatch(rows: ReadonlyArray<PhoneRestoreRow>): Partial<Preferences> {
  return Object.fromEntries(
    rows.flatMap(({ keys }) => Object.keys(keys).map((key) => [key, undefined])),
  );
}
