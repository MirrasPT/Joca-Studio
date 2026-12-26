import { lazy, type ComponentType } from "react";

import type { SettingsPath } from "~/components/settings/settingsSearch";

const PAGE_MODULES: Readonly<
  Record<SettingsPath, () => Promise<{ readonly default: ComponentType }>>
> = {
  "/settings/general": () =>
    import("~/components/settings/SettingsPanels").then((m) => ({
      default: m.GeneralSettingsPanel,
    })),
  "/settings/appearance": () =>
    import("~/components/settings/AppearanceSettingsPanel").then((m) => ({
      default: m.AppearanceSettingsPanel,
    })),
  "/settings/keybindings": () =>
    import("~/components/settings/KeybindingsSettings").then((m) => ({
      default: m.KeybindingsSettingsPanel,
    })),
  "/settings/joca": () => import("./PaginasJoca").then((m) => ({ default: m.PaginaJocaJanela })),
  "/settings/about": () =>
    import("~/components/settings/SettingsPanels").then((m) => ({ default: m.AboutSettingsPanel })),
  "/settings/open-source-licenses": () =>
    import("~/components/settings/OpenSourceLicenses").then((m) => ({
      default: m.OpenSourceLicensesPanel,
    })),
  "/settings/joca-memory": () =>
    import("./PaginasJoca").then((m) => ({ default: m.PaginaJocaMemoria })),
  "/settings/scheduled-tasks": () =>
    import("./PaginasComLigacao").then((m) => ({ default: m.PaginaRotinas })),
  "/settings/joca-proactivity": () =>
    import("./PaginasJoca").then((m) => ({ default: m.PaginaJocaProatividade })),
  "/settings/joca-rules": () =>
    import("./PaginasJoca").then((m) => ({ default: m.PaginaJocaRegras })),
  "/settings/assistant-window": () =>
    import("./PaginasJoca").then((m) => ({ default: m.PaginaJanelaDoAssistente })),
  "/settings/threads": () =>
    import("~/components/settings/SettingsPanels").then((m) => ({
      default: m.ThreadsSettingsPanel,
    })),
  "/settings/projects": () =>
    import("~/components/settings/ProjectsSettings").then((m) => ({ default: m.ProjectsSettings })),
  "/settings/chat": () =>
    import("~/components/settings/SettingsPanels").then((m) => ({ default: m.ChatSettingsPanel })),
  "/settings/diffs": () =>
    import("~/components/settings/SettingsPanels").then((m) => ({ default: m.DiffsSettingsPanel })),
  "/settings/archived": () =>
    import("~/components/settings/ArchivedThreadsPanel").then((m) => ({
      default: m.ArchivedThreadsPanel,
    })),
  "/settings/voice": () =>
    import("~/components/settings/VoiceSettingsPanel").then((m) => ({
      default: m.VoiceSettingsPanel,
    })),
  "/settings/snap-shot": () =>
    import("~/components/settings/SnapShotSettings").then((m) => ({ default: m.SnapShotSettings })),
  "/settings/providers": () =>
    import("./PaginasComLigacao").then((m) => ({ default: m.PaginaContas })),
  "/settings/passwords": () =>
    import("../cofre/PaginaCofre").then((m) => ({ default: m.PaginaCofre })),
  "/settings/conexoes": () =>
    import("../conexoes/PaginaConexoes").then((m) => ({ default: m.PaginaConexoes })),
  "/settings/source-control": () =>
    import("~/components/settings/SourceControlSettings").then((m) => ({
      default: m.SourceControlSettingsPanel,
    })),
  "/settings/browser": () =>
    import("~/components/settings/IntegrationsSettings").then((m) => ({
      default: m.BrowserSettingsPanel,
    })),
  "/settings/tools": () =>
    import("~/components/settings/ToolsSettingsPanel").then((m) => ({
      default: m.ToolsSettingsPanel,
    })),
  "/settings/connections": () =>
    import("./PaginasComLigacao").then((m) => ({ default: m.PaginaMaquinas })),
  "/settings/access": () =>
    import("./PaginasComLigacao").then((m) => ({ default: m.PaginaAcesso })),
  "/settings/computer-use": () =>
    import("./PaginasJoca").then((m) => ({ default: m.PaginaControloDoComputador })),
  "/settings/notifications": () =>
    import("./PaginasJoca").then((m) => ({ default: m.PaginaAvisos })),
  "/settings/maintenance": () =>
    import("~/components/settings/SettingsPanels").then((m) => ({
      default: m.MaintenanceSettingsPanel,
    })),
  "/settings/diagnostics": () =>
    import("~/components/settings/DiagnosticsSettings").then((m) => ({
      default: m.DiagnosticsSettingsPanel,
    })),
  "/settings/devices": () =>
    import("~/components/settings/IntegrationsSettings").then((m) => ({
      default: m.DevicesSettingsPanel,
    })),
  "/settings/worktrees": () =>
    import("~/components/settings/WorktreesSettings").then((m) => ({
      default: m.WorktreesSettingsPanel,
    })),
  "/settings/labs": () =>
    import("~/components/settings/LabsSettingsPanel").then((m) => ({
      default: m.LabsSettingsPanel,
    })),
};

export const SETTINGS_PAGE_COMPONENTS = Object.fromEntries(
  Object.entries(PAGE_MODULES).map(([page, load]) => [page, lazy(load)]),
) as unknown as Readonly<Record<SettingsPath, ComponentType>>;

export function preloadSettingsPage(page: SettingsPath): void {
  // A failed preload is retried, and reported, when the page opens.
  void PAGE_MODULES[page]().catch(() => undefined);
}
