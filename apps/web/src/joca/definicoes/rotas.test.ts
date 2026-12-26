import { JOCA_SETTINGS_GROUPS } from "@t3tools/client-runtime/state/joca-definicoes";
import { describe, expect, it } from "vite-plus/test";

import { SETTINGS_SECTION_LABELS, type SettingsPath } from "~/components/settings/settingsSearch";
import { GROUP_PAGES, settingsGroupPath } from "./paginas";
import { movedSettingsLocation, readSettingsLocation, settingsLocation } from "./rotas";

/** Follows an address the way the settings route does: one redirect at most. */
function open(address: string) {
  const [pathname = "", hash = ""] = address.split("#");
  const moved = movedSettingsLocation(pathname, hash);
  const landed = moved ?? { to: pathname, hash };
  expect(movedSettingsLocation(landed.to, landed.hash), `${address} redirects twice`).toBeNull();
  const shown = readSettingsLocation(landed.to, landed.hash);
  return shown === null ? null : [shown.group, shown.page, shown.targetId];
}

const settingsRoutePaths = Object.keys(import.meta.glob("../../routes/_chat.settings.*.tsx")).map(
  (file) => `/settings/${file.split("_chat.settings.")[1]?.replace(".tsx", "")}`,
);

describe("settings addresses", () => {
  it("keeps every page in exactly one group", () => {
    const pages = JOCA_SETTINGS_GROUPS.flatMap(({ id }) => GROUP_PAGES[id].map(({ page }) => page));
    expect(pages.toSorted()).toEqual(
      (Object.keys(SETTINGS_SECTION_LABELS) as SettingsPath[]).toSorted(),
    );
    const anchors = JOCA_SETTINGS_GROUPS.flatMap(({ id }) =>
      GROUP_PAGES[id].map(({ anchor }) => `${id}#${anchor}`),
    );
    expect(new Set(anchors).size).toBe(anchors.length);
  });

  it("opens each page at its new address and at its old one", () => {
    for (const { id } of JOCA_SETTINGS_GROUPS) {
      for (const { page } of GROUP_PAGES[id]) {
        const { to, hash } = settingsLocation(page);
        expect(open(`${to}#${hash}`), page).toEqual([id, page, null]);
        expect(open(page), page).toEqual([id, page, null]);
      }
    }
  });

  it("leaves no settings address the app had without a page", () => {
    const old = [
      "about access appearance archived auto-settle beta browser chat conexoes connections devices",
      "diagnostics diffs general integrations joca joca-memory joca-proactivity joca-rules",
      "keybindings labs maintenance open-source-licenses passwords projects providers",
      "scheduled-tasks secrets snap-shot source-control storage threads tools voice worktrees",
    ].flatMap((line) => line.split(" "));
    expect(old).toHaveLength(35);
    for (const name of old) expect(open(`/settings/${name}`)?.[1], name).toBeTruthy();
    expect(settingsRoutePaths.length).toBeGreaterThan(30);
    for (const path of settingsRoutePaths) {
      expect(open(path), path).not.toBeNull();
    }
  });

  it.each([
    ["/settings/general#text-generation-model", "chats", "/settings/threads"],
    ["/settings/general#notifications", "notifications", "/settings/notifications"],
    ["/settings/connections#authorized-clients", "machines", "/settings/access"],
    ["/settings/connections#network-access", "machines", "/settings/access"],
    ["/settings/source-control#worktree-branch-naming", "advanced", "/settings/worktrees"],
    ["/settings/appearance#diff-color-scheme", "chats", "/settings/diffs"],
    ["/settings/storage#storage-worktrees", "advanced", "/settings/worktrees"],
    ["/settings/integrations#devices", "advanced", "/settings/devices"],
    ["/settings/auto-settle#snooze-options", "chats", "/settings/threads"],
    ["/settings/joca-proactivity#joca-notices", "notifications", "/settings/notifications"],
    ["/settings/joca-rules#joca-computer-use", "machines", "/settings/computer-use"],
    ["/settings/passwords#joca-cards", "vault", "/settings/passwords"],
  ])("sends %s to where its row lives now", (address, group, page) => {
    expect(open(address)?.slice(0, 2)).toEqual([group, page]);
  });

  it("opens the row a link names, on its page", () => {
    const { to, hash } = settingsLocation("/settings/appearance", "theme");
    expect(open(`${to}#${hash}`)).toEqual(["general", "/settings/appearance", "theme"]);
    expect(open("/settings/keybindings#keybinding-sidebar.toggle")).toEqual([
      "general",
      "/settings/keybindings",
      "keybinding-sidebar.toggle",
    ]);
  });

  it("opens an area's rows on the page the area already has", () => {
    for (const anchor of ["joca-github-account", "joca-github-projects"]) {
      expect(open(`/settings/integrations-skills#${anchor}`), anchor).toEqual([
        "integrations-skills",
        "/settings/source-control",
        anchor,
      ]);
    }
  });

  it("opens Advanced closed", () => {
    expect(open(settingsGroupPath("advanced"))).toEqual(["advanced", null, null]);
  });
});
