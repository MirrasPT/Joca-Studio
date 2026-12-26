import {
  DEFAULT_SERVER_SETTINGS,
  type ServerSettings,
  type ServerSettingsPatch,
} from "@t3tools/contracts";
import {
  type ClientSettings,
  type ClientSettingsPatch,
  DEFAULT_UNIFIED_SETTINGS,
  type UnifiedSettings,
} from "@t3tools/contracts/settings";
import type { JocaSettingsGroupId } from "@t3tools/client-runtime/state/joca-definicoes";
import * as Equal from "effect/Equal";
import { msg } from "gt-react";

import {
  isDefaultSidebarRowLayout,
  resolveSidebarRowLayout,
} from "~/components/sidebar/sidebarRowLayout";
import {
  isDefaultThreadDetailsOrder,
  isDefaultThreadDetailsVisibility,
  resolveThreadDetailsOrder,
  resolveThreadDetailsVisibility,
  RESET_THREAD_DETAILS_ITEMS,
} from "~/components/chat/threadDetailsItems";

export interface RestoreRow {
  readonly group: JocaSettingsGroupId;
  readonly label: string;
  readonly keys: ReadonlyArray<keyof UnifiedSettings>;
  /** For a row that also holds something of this device alone: what that part is called. */
  readonly deviceLabel?: string;
  /** For values whose stored form has more than one way to say "default". */
  readonly isDefault?: (settings: UnifiedSettings) => boolean;
}

const row = (
  group: JocaSettingsGroupId,
  label: string,
  ...keys: ReadonlyArray<keyof UnifiedSettings>
): RestoreRow => ({ group, label, keys });

/**
 * What restoring a group puts back, beside the catalog's own options. Left out on purpose: anything
 * the user wrote or collected (words, addresses, instructions, scripts, accounts, history, projects),
 * anything that deletes or starts keeping it, and anything that grants access or lowers a protection.
 */
export const RESTORE_ROWS: ReadonlyArray<RestoreRow> = [
  row("general", "Language", "language"),
  row("general", "Time format", "timestampFormat"),
  row("general", "Show usage consumed", "usageLimitsShowUsed"),
  row("general", "Project Grouping", "sidebarProjectGroupingMode"),
  row("general", "Project order", "sidebarProjectSortOrder"),
  row("general", "Working section", "sidebarWorkingShelfEnabled"),
  row("general", "Unpin confirmation", "confirmThreadUnpin"),
  row("general", "Archive confirmation", "confirmThreadArchive"),
  row("general", "Terminal close confirmation", "confirmTerminalClose"),
  row("general", "Delete confirmation", "confirmThreadDelete"),
  row("general", "Quit shortcut", "confirmQuit"),
  row("general", "Contrast", "appearanceContrast"),
  row("general", "Glass opacity", "glassOpacity"),
  row("general", "Chat width", "chatWidth"),
  row("general", "HTML preview width", "htmlPreviewWidth"),
  row("general", "Effort display", "effortDisplay"),
  row("general", "Render math", "mathRenderingEnabled"),
  row("general", "Panel animations", "panelAnimationDurationMs"),
  row("general", "Environment identification", "environmentIdentificationMode"),
  row("general", "Word wrap", "wordWrap"),
  row("general", "Composer context", "persistComposerContextStrip"),
  row("general", "Shared panel width", "sharedPanelWidth"),
  {
    ...row("general", "Interface font", "fontFamilySans", "fontSizeInterface"),
    deviceLabel: msg("Interface font size"),
  },
  {
    ...row("general", "Prompt font", "fontFamilyComposer", "fontSizePrompt"),
    deviceLabel: msg("Prompt font size"),
  },
  {
    ...row("general", "Code font", "fontFamilyCode", "fontSizeCode"),
    deviceLabel: msg("Code font size"),
  },
  {
    ...row("general", "Terminal font", "fontFamilyTerminal", "fontSizeTerminal"),
    deviceLabel: msg("Terminal font size"),
  },
  row("general", "Font smoothing", "fontSmoothing"),
  {
    ...row("general", "Sidebar thread rows", "sidebarRowLayout", "sidebarRowLayoutSetAt"),
    isDefault: (settings) =>
      isDefaultSidebarRowLayout(resolveSidebarRowLayout(settings.sidebarRowLayout)),
  },
  {
    ...row(
      "general",
      "Thread details",
      ...(Object.keys(RESET_THREAD_DETAILS_ITEMS) as (keyof typeof RESET_THREAD_DETAILS_ITEMS)[]),
    ),
    isDefault: (settings) =>
      isDefaultThreadDetailsVisibility(resolveThreadDetailsVisibility(settings)) &&
      isDefaultThreadDetailsOrder(resolveThreadDetailsOrder(settings)),
  },

  row("assistants", "Proactivity", "jocaProactivity"),
  row("assistants", "Assistant window", "jocaAssistantWindowEnabled"),

  row("chats", "Auto-settle inactive threads", "sidebarAutoSettleAfterDays"),
  row("chats", "Keep threads with a PR", "sidebarAutoSettleKeepPullRequests"),
  row("chats", "Auto-settle merged threads", "sidebarAutoSettleOnMerge"),
  row("chats", "Resume after usage limits", "autoResumeLimitedThreads"),
  row("chats", "Snooze until limits reset", "snoozeLimitedThreads"),
  row("chats", "Snooze options", "snoozePresets"),
  row("chats", "Response streaming", "responseStreamingMode"),
  row("chats", "Continue threads after restarts", "continueThreadsAfterServerUpdate"),
  row("chats", "New thread mode", "defaultThreadEnvMode"),
  row("chats", "New worktrees start from remote", "newWorktreesStartFromOrigin"),
  row("chats", "Add project base directory", "addProjectBaseDirectory"),
  row("chats", "Clone into host folders", "ghqCloneLayout"),
  row("chats", "Text generation model", "textGenerationModelSelection"),
  row("chats", "Diff colors", "diffColorScheme"),
  row("chats", "Default diff file state", "diffFilesCollapsed"),
  row("chats", "Diff whitespace changes", "diffIgnoreWhitespace"),
  row("chats", "Diff layout", "diffLayout"),
  row(
    "chats",
    "Open subagents, pull requests, and changes panels proactively",
    "proactivePanelsEnabled",
  ),
  row("chats", "Show skills in slash menu", "showSkillsInSlashMenu"),
  row("chats", "Rich text composer", "composerRichTextEnabled"),
  row("chats", "Send shortcut", "sendShortcut"),
  row("chats", "Follow-up behavior", "followUpBehavior"),
  row("chats", "Open subagents and side chats in", "sideThreadOpenTarget"),
  row("chats", "Tool calls in chat", "toolCallVisibility"),
  row("chats", "Open threads at your last message", "openThreadsAtLastUserMessage"),
  row("chats", "Screen reader announcements", "screenReaderAnnouncements"),
  row("chats", "Screen reader window title", "screenReaderWindowTitle"),

  row("voice", "Dictation shortcut", "voiceShortcutMode"),
  row("voice", "Transcription language", "speechLanguage"),
  row("voice", "Translate to English", "speechTranslateToEnglish"),
  row("voice", "Silence filtering", "speechSilenceFiltering"),
  row("voice", "Streaming transcription", "speechStreaming"),
  row("voice", "Remove filler words", "speechRemoveFillerWords"),
  row("voice", "Pause audio while dictating", "jocaVoicePauseMedia"),
  row("voice", "Capture shortcut", "snapShotShortcut"),
  row("voice", "Capture sound", "snapShotPlaySound", "snapShotSound"),
  row("voice", "Capture flash", "snapShotFlash"),
  row("voice", "Capture animations", "snapShotAnimations"),

  row("intelligence", "Provider update checks", "enableProviderUpdateChecks"),

  row("integrations-skills", "Browser viewport", "browserDefaultViewport"),
  row("integrations-skills", "Browser zoom", "browserDefaultZoomFactor"),
  row("integrations-skills", "Browser appearance", "browserDefaultAppearance"),
  row("integrations-skills", "Recording frame rate", "browserRecordingFrameRate"),
  row("integrations-skills", "Recording key presses", "browserRecordingShowKeyPresses"),
  row("integrations-skills", "Recording mouse presses", "browserRecordingShowMousePresses"),
  row("integrations-skills", "Open links in", "browserLinkTarget"),
  row("integrations-skills", "Search engine", "browserSearchEngine"),
  row("integrations-skills", "Floating preview", "browserAutoShowFloatingPreview"),
  row("integrations-skills", "Open pull requests in T3 Code", "pullRequestLinksOpenInApp"),

  row("machines", "Load balancing", "loadBalancingEnabled"),

  row("notifications", "Thread notifications", "notificationMode"),
  row("notifications", "Only when a thread needs you", "notificationsOnlyWhenNeeded"),
  row("notifications", "In-app notifications", "inAppNotificationsEnabled"),

  row(
    "advanced",
    "Background activity",
    "backgroundActivity",
    "backgroundActivityProfile",
    "automaticGitFetchInterval",
    "providerHealthRefreshInterval",
  ),
  row("advanced", "Keep awake while agents work", "keepAwakeWhileAgentsWork"),
];

/** The group's rows whose value is no longer the one the app ships with. */
export function changedRestoreRows(
  group: JocaSettingsGroupId,
  settings: UnifiedSettings,
): ReadonlyArray<RestoreRow> {
  return RESTORE_ROWS.filter(
    (candidate) =>
      candidate.group === group &&
      !(candidate.isDefault
        ? candidate.isDefault(settings)
        : candidate.keys.every((key) =>
            Equal.equals(settings[key], DEFAULT_UNIFIED_SETTINGS[key]),
          )),
  );
}

/** The default of every key in the rows, split by where it is saved. */
export function restorePatch(rows: ReadonlyArray<Pick<RestoreRow, "keys">>): {
  readonly devicePatch: ClientSettingsPatch;
  readonly machinePatch: ServerSettingsPatch;
} {
  const entries = rows.flatMap(({ keys }) =>
    keys.map((key) => [key, DEFAULT_UNIFIED_SETTINGS[key]] as const),
  );
  const isServerKey = (key: string): key is keyof ServerSettings => key in DEFAULT_SERVER_SETTINGS;
  return {
    devicePatch: Object.fromEntries(
      entries.filter(([key]) => !isServerKey(key)),
    ) as Partial<ClientSettings>,
    machinePatch: Object.fromEntries(
      entries.filter(([key]) => isServerKey(key)),
    ) as ServerSettingsPatch,
  };
}
