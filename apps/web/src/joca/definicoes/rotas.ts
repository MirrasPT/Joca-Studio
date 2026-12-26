import {
  JOCA_SETTINGS_CATALOG,
  type JocaSettingsGroupId,
} from "@t3tools/client-runtime/state/joca-definicoes";

import { settingsSearchTargetPages, type SettingsPath } from "~/components/settings/settingsSearch";
import {
  AREA_PAGES,
  defaultSettingsPage,
  GROUP_PAGES,
  settingsGroupOf,
  settingsGroupPath,
  settingsPageAt,
  settingsPageHome,
  type SettingsGroupPath,
} from "./paginas";

export interface SettingsLocation {
  readonly to: SettingsGroupPath;
  readonly hash: string;
}

const RENAMED_PATHS: ReadonlyMap<string, SettingsPath> = new Map([
  ["/settings/integrations", "/settings/browser"],
  ["/settings/storage", "/settings/maintenance"],
  ["/settings/beta", "/settings/labs"],
  ["/settings/auto-settle", "/settings/threads"],
  ["/settings/secrets", "/settings/conexoes"],
]);

/** Section anchors that are not search results, or moved to another page. */
const SECTION_PAGES: ReadonlyMap<string, SettingsPath> = new Map([
  ["authorized-clients", "/settings/access"],
  ["text-generation", "/settings/threads"],
  ["about", "/settings/about"],
  ["auto-settle", "/settings/threads"],
  ["notifications", "/settings/notifications"],
  ["horario", "/settings/notifications"],
  ["joca-notices", "/settings/notifications"],
  ["joca-computer-use", "/settings/computer-use"],
  ["joca-window", "/settings/joca"],
  ["joca-memory", "/settings/joca-memory"],
  ["joca-office", "/settings/joca-memory"],
  ["instrucoes", "/settings/joca-memory"],
  ["joca-proactivity", "/settings/joca-proactivity"],
  ["joca-rules", "/settings/joca-rules"],
  ["armazenamento", "/settings/maintenance"],
  ["origens-segredos", "/settings/conexoes"],
]);

/** Readable anchors from the settings map, to the id the page's section carries. */
const SECTION_ALIASES: ReadonlyMap<string, string> = new Map([
  ["horario", "joca-notices"],
  ["instrucoes", "joca-office"],
  ["armazenamento", "storage-artifacts"],
  ["origens-segredos", "secret-providers"],
]);

const catalogSections = new Map(
  JOCA_SETTINGS_CATALOG.flatMap((section) =>
    [section.id, ...section.options.map((option) => option.targetId)].map(
      (id) => [id, section] as const,
    ),
  ),
);

const cleanHash = (hash: string) => hash.replace(/^#/, "");

/** The page an anchor belongs to, preferring the page and group the link names. */
function anchorPage(
  anchor: string,
  near: { readonly page?: SettingsPath; readonly group?: JocaSettingsGroupId },
): SettingsPath | null {
  const pages = settingsSearchTargetPages(anchor);
  return (
    pages.find((page) => page === near.page) ??
    pages.find((page) => settingsPageHome(page).group === near.group) ??
    SECTION_PAGES.get(anchor) ??
    pages[0] ??
    null
  );
}

/** Where a page lives now. An anchor nothing else knows keeps its page in front of it. */
export function settingsLocation(page: SettingsPath, targetId = ""): SettingsLocation {
  const { group, anchor } = settingsPageHome(page);
  const to = settingsGroupPath(group);
  if (!targetId || targetId === anchor) {
    return { to, hash: defaultSettingsPage(group) === page ? "" : anchor };
  }
  return {
    to,
    hash: readSettingsLocation(to, targetId)?.page === page ? targetId : `${anchor}/${targetId}`,
  };
}

/** The page and the row a group address shows. */
export function readSettingsLocation(pathname: string, rawHash: string) {
  const group = settingsGroupOf(pathname);
  if (group === null) return null;
  const hash = cleanHash(rawHash);
  const fallback = defaultSettingsPage(group);
  if (!hash) return { group, page: fallback, targetId: null };
  const [prefix = "", ...rest] = hash.split("/");
  const named = GROUP_PAGES[group].find(({ anchor }) => anchor === prefix);
  if (named) return { group, page: named.page, targetId: rest.join("/") || null };
  const targetId = SECTION_ALIASES.get(hash) ?? hash;
  const section = catalogSections.get(hash);
  if (section?.groupId === group) {
    return { group, page: AREA_PAGES[section.area] ?? fallback, targetId };
  }
  const page = anchorPage(hash, { ...(fallback ? { page: fallback } : {}), group });
  return page && settingsPageHome(page).group === group
    ? { group, page, targetId }
    : { group, page: fallback, targetId };
}

/** Where an old settings link lives now, or null when it is already the current address. */
export function movedSettingsLocation(
  rawPathname: string,
  rawHash: string,
): SettingsLocation | null {
  const pathname = rawPathname.replace(/\/+$/, "");
  const hash = cleanHash(rawHash);
  const group = settingsGroupOf(pathname);
  if (group !== null) {
    const isOwn =
      !hash ||
      catalogSections.get(hash)?.groupId === group ||
      GROUP_PAGES[group].some(({ anchor }) => anchor === hash.split("/")[0]);
    if (isOwn) return null;
    const optionGroup = catalogSections.get(hash)?.groupId;
    if (optionGroup) return { to: settingsGroupPath(optionGroup), hash };
    const page = anchorPage(hash, { group });
    return page && settingsPageHome(page).group !== group ? settingsLocation(page, hash) : null;
  }
  const page =
    RENAMED_PATHS.get(pathname) ?? (settingsPageAt(pathname) ? (pathname as SettingsPath) : null);
  if (page === null) return null;
  return settingsLocation((hash && anchorPage(hash, { page })) || page, hash);
}
