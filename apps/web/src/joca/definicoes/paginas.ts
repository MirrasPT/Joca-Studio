import {
  JOCA_SETTINGS_GROUPS,
  type JocaSettingsArea,
  type JocaSettingsGroupId,
} from "@t3tools/client-runtime/state/joca-definicoes";

import type { SettingsPath } from "~/components/settings/settingsSearch";

export type SettingsGroupPath = `/settings/${JocaSettingsGroupId}`;

interface GroupPage {
  readonly page: SettingsPath;
  /** The page's own anchor, `/settings/<group>#<anchor>`. */
  readonly anchor: string;
}

/** Every settings page, in the group it lives in. The first page of a group opens with it. */
export const GROUP_PAGES: Readonly<Record<JocaSettingsGroupId, ReadonlyArray<GroupPage>>> = {
  general: [
    { page: "/settings/general", anchor: "preferencias" },
    { page: "/settings/appearance", anchor: "aspeto" },
    { page: "/settings/keybindings", anchor: "atalhos" },
    { page: "/settings/joca", anchor: "arranque" },
    { page: "/settings/about", anchor: "acerca" },
    { page: "/settings/open-source-licenses", anchor: "licencas" },
  ],
  assistants: [
    { page: "/settings/joca-memory", anchor: "memoria" },
    { page: "/settings/scheduled-tasks", anchor: "rotinas" },
    { page: "/settings/joca-proactivity", anchor: "proatividade" },
    { page: "/settings/joca-rules", anchor: "permissoes" },
    { page: "/settings/assistant-window", anchor: "janela" },
  ],
  chats: [
    { page: "/settings/threads", anchor: "comportamento" },
    { page: "/settings/projects", anchor: "projetos" },
    { page: "/settings/chat", anchor: "escrita" },
    { page: "/settings/diffs", anchor: "alteracoes" },
    { page: "/settings/archived", anchor: "arquivo" },
  ],
  voice: [
    { page: "/settings/voice", anchor: "ditado" },
    { page: "/settings/snap-shot", anchor: "captura-manual" },
  ],
  intelligence: [{ page: "/settings/providers", anchor: "contas-modelos" }],
  vault: [{ page: "/settings/passwords", anchor: "acessos" }],
  "integrations-skills": [
    { page: "/settings/conexoes", anchor: "contas" },
    { page: "/settings/source-control", anchor: "github" },
    { page: "/settings/browser", anchor: "browser" },
    { page: "/settings/tools", anchor: "ferramentas" },
  ],
  machines: [
    { page: "/settings/connections", anchor: "maquinas" },
    { page: "/settings/access", anchor: "acesso" },
    { page: "/settings/computer-use", anchor: "controlo" },
  ],
  notifications: [{ page: "/settings/notifications", anchor: "avisos" }],
  advanced: [
    { page: "/settings/maintenance", anchor: "manutencao" },
    { page: "/settings/diagnostics", anchor: "diagnostico" },
    { page: "/settings/devices", anchor: "emuladores" },
    { page: "/settings/worktrees", anchor: "worktrees" },
    { page: "/settings/labs", anchor: "experiencias" },
  ],
};

/** Areas whose section is a page of the group already, so it is not drawn a second time. */
export const AREA_PAGES: Readonly<Partial<Record<JocaSettingsArea, SettingsPath>>> = {
  github: "/settings/source-control",
};

const PAGE_HOMES = new Map(
  JOCA_SETTINGS_GROUPS.flatMap(({ id }) =>
    GROUP_PAGES[id].map(({ page, anchor }) => [page as string, { group: id, anchor }] as const),
  ),
);

export function settingsPageHome(page: SettingsPath): {
  readonly group: JocaSettingsGroupId;
  readonly anchor: string;
} {
  return PAGE_HOMES.get(page)!;
}

export function settingsPageAt(page: string) {
  return PAGE_HOMES.get(page) ?? null;
}

export function settingsGroupPath(group: JocaSettingsGroupId): SettingsGroupPath {
  return `/settings/${group}`;
}

export function settingsGroupOf(pathname: string): JocaSettingsGroupId | null {
  const id = pathname.replace(/\/+$/, "").replace(/^\/settings\//, "");
  return JOCA_SETTINGS_GROUPS.find((group) => group.id === id)?.id ?? null;
}

/** Advanced opens closed: its pages are listed, and none shows until one is picked. */
export function defaultSettingsPage(group: JocaSettingsGroupId): SettingsPath | null {
  return group === "advanced" ? null : GROUP_PAGES[group][0]!.page;
}
