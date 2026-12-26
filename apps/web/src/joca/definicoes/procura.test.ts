import type { JocaSettingsAccess } from "@t3tools/client-runtime/state/joca-definicoes";
import { DEFAULT_SERVER_SETTINGS, jocaPersonSettings } from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { expect, it } from "vite-plus/test";

import {
  filterAvailableSettingsSearchItems,
  searchSettings,
} from "~/components/settings/settingsSearch";
import { areaSearchItems, EVERYDAY_TERMS, GROUP_SEARCH_ITEMS, PAGE_SEARCH_ITEMS } from "./procura";

const access: JocaSettingsAccess = {
  client: DEFAULT_CLIENT_SETTINGS,
  server: DEFAULT_SERVER_SETTINGS,
  person: jocaPersonSettings({}),
  updateClient: async () => {},
  updateServer: async () => {},
  updatePerson: async () => {},
};
const rows = filterAvailableSettingsSearchItems({
  hasEnvironment: true,
  hasProviderSettingsEnvironment: true,
  canManageLocalBackend: true,
  isWslSettingsRowVisible: true,
  hasThreadAutoSettlement: true,
  hasPrimaryEnvironment: true,
});
const items = [...GROUP_SEARCH_ITEMS, ...PAGE_SEARCH_ITEMS, ...areaSearchItems(access), ...rows];
const found = (query: string) => searchSettings(query, items).map((item) => item.id);

it.each([
  ["prints", "snap-shot-enabled"],
  ["captura", "snap-shot-enabled"],
  ["screenshot", "snap-shot-enabled"],
  ["atalho", "keybindings"],
  ["ATALHOS", "keybindings"],
  ["cofre", "group-vault"],
  ["lingua", "language"],
  ["memória", "joca-memoria"],
  ["o que sabe de mim", "joca-memoria"],
  ["esquecer", "joca-memoria"],
  ["avisos", "group-notifications"],
])("finds %s", (query, id) => {
  expect(found(query)).toContain(id);
});

it("gives everyday words only to rows that exist", () => {
  const ids = new Set(rows.map((item) => item.id));
  expect(Object.keys(EVERYDAY_TERMS).filter((id) => !ids.has(id))).toEqual([]);
});
