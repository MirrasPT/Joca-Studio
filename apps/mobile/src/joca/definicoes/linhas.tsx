import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import {
  JOCA_SETTINGS_GROUPS,
  type JocaSettingsGroupId,
} from "@t3tools/client-runtime/state/joca-definicoes";
import { deriveProjectGroupLabel } from "@t3tools/client-runtime/state/project-grouping";
import { hasToolsSettings } from "@t3tools/client-runtime/tools-settings";
import { msg, useGT, useMessages } from "gt-react-native";
import type { ComponentProps } from "react";

import type { SettingsRow } from "../../features/settings/components/SettingsRow";
import type { SettingsPageTarget } from "../../features/settings/components/settings-page-targets";
import { useSettingsEnvironmentFilter } from "../../features/settings/settings-environment-filter";
import type { SettingsSearchRow } from "../../features/settings/settings-search";
import { mcpFailuresByEnvironmentAtom } from "../../state/presentation";
import { useSavedRemoteConnections } from "../../state/use-remote-environment-registry";
import { areaSectionsOf, useJocaSettingsAccess } from "./acesso";
import { type GroupedPageName, PAGE_GROUPS } from "./grupos";
import { settingsText } from "./pessoa";

export type SettingsListRow = ComponentProps<typeof SettingsRow> & SettingsSearchRow;

const GROUP_ICONS: Readonly<Record<JocaSettingsGroupId, SettingsListRow["icon"]>> = {
  general: "gearshape",
  assistants: "person.2",
  chats: "bubble.left.and.bubble.right",
  voice: "mic",
  intelligence: "brain",
  vault: "lock",
  "integrations-skills": "link",
  machines: "desktopcomputer",
  notifications: "bell.badge",
  advanced: "wrench.and.screwdriver",
};

/** What each page is for, under its name. */
const PAGE_HINTS: Readonly<Partial<Record<GroupedPageName, string>>> = {
  SettingsLanguage: msg("The language of the app on this phone."),
  SettingsAppearance: msg("Colors, light or dark, and the size of the text."),
  SettingsThreadRows: msg("What each chat shows in the list and what a swipe does."),
  SettingsNavigation: msg("Which tabs show at the bottom and in what order."),
  SettingsKeyboard: msg("What the Return key does while you write."),
  SettingsAbout: msg("Version, updates and licenses."),
  JocaEscritorio: msg("How the assistant should talk and work."),
  JocaProatividade: msg("How much the assistant does without being asked."),
  SettingsScheduledTasks: msg("Work that starts by itself at set times."),
  SettingsThreads: msg("How a new chat starts and what happens to old ones."),
  SettingsFollowUp: msg("What happens to a message sent while the agent works."),
  SettingsOrganization: msg("How projects and new chats are grouped in the list."),
  SettingsArchive: msg("Chats you put away. You can bring them back."),
  SettingsVoice: msg("Microphone, turning speech into text and reading aloud."),
  SettingsProviderAccounts: msg("Your Claude, Codex and other AI accounts."),
  SettingsUsage: msg("How much you have used of each account."),
  JocaConexoes: msg("Google, GitHub and the other services the assistant uses."),
  SettingsTools: msg("Extra tools the agents can use."),
  SettingsEnvironmentSourceControl: msg("Where code and issues are kept, like GitHub."),
  SettingsEnvironments: msg("The computers this phone works with."),
  JocaNotificacoes: msg("What needs you now."),
  JocaAvisos: msg("When routines notify you and at what hours they stay quiet."),
  SettingsEnvironmentMaintenance: msg("Updates and restarts of your computers."),
  SettingsWorktrees: msg("The separate project copies chats work in."),
  SettingsClientStorage: msg("Space the app takes on this phone."),
  SettingsDiagnostics: msg("What went wrong, for when you ask for help."),
  JocaRelatorio: msg("Prepare a report you can read before you share it."),
  SettingsLabs: msg("Features still being tried out. They can change or go away."),
};

/** Every settings page, in the order its group lists them. */
function useSettingsPageRows(): ReadonlyArray<
  SettingsListRow & { readonly page: GroupedPageName }
> {
  const gt = useGT();
  const navigation = useNavigation();
  const { savedConnectionsById } = useSavedRemoteConnections();
  const { selectedTargets, projectGroups, selectedProjectKey } = useSettingsEnvironmentFilter();
  const mcpFailures = useAtomValue(mcpFailuresByEnvironmentAtom);
  const noServerTargets = selectedTargets.length === 0;
  const selectedProject = projectGroups.find((group) => group.key === selectedProjectKey);
  const scopedProjectMembers =
    selectedProject?.members
      .map((member) => member.project)
      .filter((project) =>
        selectedTargets.some((target) => target.environmentId === project.environmentId),
      ) ?? [];
  const projectLabel =
    selectedProject && scopedProjectMembers.length > 0
      ? deriveProjectGroupLabel({
          groupKey: selectedProject.key,
          representative: scopedProjectMembers[0]!,
          members: scopedProjectMembers,
        })
      : (selectedProject?.label ?? gt`Unavailable project`);
  const page = (
    target: SettingsPageTarget & GroupedPageName,
    icon: SettingsListRow["icon"],
    label: string,
    extra?: Partial<SettingsListRow>,
  ) => ({ id: target, page: target, icon, label, target, ...extra });
  const serverPage = (
    target: SettingsPageTarget & GroupedPageName,
    icon: SettingsListRow["icon"],
    label: string,
    extra?: Partial<SettingsListRow>,
  ) => page(target, icon, label, { disabled: noServerTargets, ...extra });
  const assistantPage = (
    name: Exclude<
      Extract<GroupedPageName, `Joca${string}`>,
      "JocaAssistente" | "JocaAssistenteParte"
    >,
    icon: SettingsListRow["icon"],
    label: string,
    terms: ReadonlyArray<string>,
  ) => ({ id: name, page: name, icon, label, terms, onPress: () => navigation.navigate(name) });

  return [
    page("SettingsLanguage", "globe", gt`Language`, { terms: ["língua", "idioma"] }),
    page("SettingsAppearance", "paintbrush", gt`Appearance`, {
      terms: ["tema", "cores", "escuro", "letra"],
    }),
    page("SettingsThreadRows", "text.alignleft", gt`Thread rows`),
    page("SettingsNavigation", "line.3.horizontal", gt`Navigation tabs`),
    page("SettingsKeyboard", "keyboard", gt`Keyboard`, { terms: ["atalho", "teclas"] }),
    page("SettingsAbout", "info.circle", gt`About`, { terms: ["versão", "atualizar"] }),

    assistantPage("JocaEscritorio", "pencil", gt`Instructions and preferences`, [
      "office",
      "instruções",
    ]),
    assistantPage("JocaProatividade", "bolt.circle", gt`Proactivity`, ["iniciativa"]),
    page("SettingsScheduledTasks", "clock", gt`Scheduled tasks`, {
      terms: ["rotinas", "alarme", "tarefas agendadas"],
    }),

    serverPage("SettingsThreads", "text.bubble", gt`Threads`),
    page("SettingsFollowUp", "bubble.left.and.bubble.right", gt`Messages`),
    page("SettingsOrganization", "folder", gt`Organization`),
    page(
      "SettingsProjectOverview",
      "folder",
      gt`Projects`,
      selectedProjectKey === null ? {} : { value: projectLabel },
    ),
    page("SettingsArchive", "archivebox", gt`Archive`, { terms: ["arquivo", "apagados"] }),

    page("SettingsVoice", "mic", gt`Voice`, { terms: ["microfone", "ditar"] }),

    serverPage("SettingsProviderAccounts", "person.crop.circle", gt`Providers`, {
      terms: ["contas", "subscrição"],
    }),
    page("SettingsUsage", "chart.bar.xaxis", gt`Usage`, { terms: ["gasto", "limites", "custo"] }),

    assistantPage("JocaConexoes", "link", gt`Connections`, ["google", "github", "ligações"]),
    // As on web, only once an environment has MCP servers, one that failed, or the gateway on.
    ...(selectedTargets.some(
      (target) =>
        hasToolsSettings(target.serverConfig.settings) ||
        mcpFailures.some((entry) => entry.environmentId === target.environmentId),
    )
      ? [serverPage("SettingsTools", "wrench.and.screwdriver", gt`Tools`)]
      : []),
    serverPage(
      "SettingsEnvironmentSourceControl",
      "arrow.triangle.branch",
      gt`Source control & issues`,
    ),

    page("SettingsEnvironments", "desktopcomputer", gt`Environments`, {
      value: `${Object.keys(savedConnectionsById).length}`,
      valuePosition: "trailing",
      terms: ["computadores", "máquinas", "juntar computador", "vps"],
    }),

    assistantPage("JocaNotificacoes", "bell.badge", gt`Notifications`, ["sino", "alertas"]),
    assistantPage("JocaAvisos", "clock", gt`Notices and quiet hours`, ["silêncio", "horário"]),

    serverPage("SettingsEnvironmentMaintenance", "arrow.clockwise", gt`Maintenance`, {
      terms:
        selectedProjectKey === null &&
        selectedTargets.some((target) => target.serverConfig.environment.capabilities.agentFeedback)
          ? [msg({ context: "settings search keyword" })`agent feedback`]
          : [],
    }),
    serverPage("SettingsWorktrees", "square.on.square", gt`Worktrees`),
    page("SettingsClientStorage", "internaldrive", gt`Client Storage`, {
      terms: ["espaço", "limpar"],
    }),
    page("SettingsDiagnostics", "stethoscope", gt`Diagnostics`, { terms: ["erros"] }),
    assistantPage("JocaRelatorio", "exclamationmark.triangle", gt`Report a problem`, [
      "falhou",
      "erro",
      "ajuda",
    ]),
    page("SettingsLabs", "flask", gt`Labs`),
  ];
}

export function useSettingsGroupPageRows(
  group: JocaSettingsGroupId,
): ReadonlyArray<SettingsListRow> {
  const m = useMessages();
  return useSettingsPageRows()
    .filter(({ page }) => PAGE_GROUPS[page] === group)
    .map(({ page, ...row }) => {
      const hint = PAGE_HINTS[page];
      return row.value === undefined && hint
        ? { ...row, value: m(hint), valuePosition: "below" as const }
        : row;
    });
}

export function settingsGroupRows(): ReadonlyArray<SettingsListRow> {
  return JOCA_SETTINGS_GROUPS.map(({ id, title, help, terms }) => ({
    id: `group-${id}`,
    icon: GROUP_ICONS[id],
    label: settingsText(title),
    group: id,
    terms: [title.en, title.pt, help.en, help.pt, ...terms],
  }));
}

/** The pages and the areas' options, under the name of their group. */
export function useSettingsSearchSections(): ReadonlyArray<{
  readonly title: string;
  readonly rows: ReadonlyArray<SettingsListRow>;
}> {
  const pages = useSettingsPageRows();
  const access = useJocaSettingsAccess();
  return JOCA_SETTINGS_GROUPS.map(({ id, title }) => ({
    title: settingsText(title),
    rows: [
      ...pages.filter(({ page }) => PAGE_GROUPS[page] === id).map(({ page: _, ...row }) => row),
      ...areaSectionsOf(id, access).flatMap((section) =>
        section.options
          .filter((option) => option.availability(access) === "available")
          .map((option) => ({
            id: option.targetId,
            icon: GROUP_ICONS[id],
            label: settingsText(option.title),
            group: id,
            groupTargetId: option.targetId,
            terms: [option.title.en, option.title.pt, ...option.terms],
          })),
      ),
    ],
  }));
}
