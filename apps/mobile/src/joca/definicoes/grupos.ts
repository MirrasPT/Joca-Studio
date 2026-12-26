import {
  JOCA_SETTINGS_GROUPS,
  type JocaSettingsGroupId,
} from "@t3tools/client-runtime/state/joca-definicoes";

import type { SettingsPageName } from "../../features/settings/settings-navigation";

type JocaPageName =
  | "JocaAssistente"
  | "JocaAssistenteNovo"
  | "JocaAssistenteParte"
  | "JocaAvisos"
  | "JocaConexoes"
  | "JocaEscritorio"
  | "JocaMemoria"
  | "JocaNotificacoes"
  | "JocaProatividade"
  | "JocaRelatorio";

/** The group of every settings page. A new page does not compile until it has one. */
export const PAGE_GROUPS: Readonly<
  Record<Exclude<SettingsPageName, "SettingsGroup"> | JocaPageName, JocaSettingsGroupId>
> = {
  SettingsLanguage: "general",
  SettingsAppearance: "general",
  SettingsThreadRows: "general",
  SettingsNavigation: "general",
  SettingsKeyboard: "general",
  SettingsAbout: "general",
  SettingsOpenSourceLicenses: "general",
  SettingsOpenSourceLicense: "general",
  JocaAssistente: "assistants",
  JocaAssistenteNovo: "assistants",
  JocaAssistenteParte: "assistants",
  JocaMemoria: "assistants",
  JocaEscritorio: "assistants",
  JocaProatividade: "assistants",
  SettingsScheduledTasks: "assistants",
  SettingsScheduledTaskNew: "assistants",
  SettingsScheduledTaskEdit: "assistants",
  SettingsScheduledTaskBranch: "assistants",
  SettingsScheduledTaskThread: "assistants",
  SettingsScheduledTaskModel: "assistants",
  SettingsThreads: "chats",
  SettingsEnvironmentNewThreads: "chats",
  SettingsEnvironmentAgentBehavior: "chats",
  SettingsFollowUp: "chats",
  SettingsOrganization: "chats",
  SettingsProjectGrouping: "chats",
  SettingsProjectOverview: "chats",
  SettingsArchive: "chats",
  SettingsVoice: "voice",
  SettingsVoiceAdvanced: "voice",
  SettingsVoiceModels: "voice",
  SettingsProviderAccounts: "intelligence",
  SettingsUsage: "intelligence",
  SettingsUsageAccount: "intelligence",
  JocaConexoes: "integrations-skills",
  SettingsTools: "integrations-skills",
  SettingsEnvironmentSourceControl: "integrations-skills",
  SettingsSourceControlProvider: "integrations-skills",
  SettingsIssueTracker: "integrations-skills",
  SettingsEnvironments: "machines",
  SettingsEnvironmentDetail: "machines",
  SettingsEnvironmentNew: "machines",
  JocaNotificacoes: "notifications",
  JocaAvisos: "notifications",
  SettingsNotifications: "notifications",
  SettingsEnvironmentMaintenance: "advanced",
  SettingsWorktrees: "advanced",
  SettingsClientStorage: "advanced",
  SettingsDiagnostics: "advanced",
  JocaRelatorio: "advanced",
  SettingsLabs: "advanced",
};

export type GroupedPageName = keyof typeof PAGE_GROUPS;

export function isSettingsGroupId(id: unknown): id is JocaSettingsGroupId {
  return JOCA_SETTINGS_GROUPS.some((group) => group.id === id);
}

/** The group a route belongs to, so the list beside it can mark it. */
export function groupOfRoute(
  route: { readonly name: string; readonly params?: object | undefined } | undefined,
): JocaSettingsGroupId | null {
  if (!route) return null;
  if (route.name === "SettingsGroup") {
    const id = (route.params as { readonly groupId?: unknown } | undefined)?.groupId;
    return isSettingsGroupId(id) ? id : null;
  }
  return Object.hasOwn(PAGE_GROUPS, route.name) ? PAGE_GROUPS[route.name as GroupedPageName] : null;
}

/**
 * Same addresses as on the computer. Voice and Notifications keep the pages those links already
 * opened here; every group also answers on `settings/group/<id>`.
 */
export const SETTINGS_GROUP_LINK = {
  path: "settings/group/:groupId",
  alias: [
    `settings/:groupId(${JOCA_SETTINGS_GROUPS.map(({ id }) => id)
      .filter((id) => id !== "voice" && id !== "notifications")
      .join("|")})`,
  ],
};
