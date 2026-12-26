// JOCA: ordenacao-sidebar — the T3 dropped its tests here; this file keeps only the fork's sort menu.
import { expect, it, vi } from "vite-plus/test";

import { findAppBarMenuItem } from "../../components/ui/menuActionItems";
import { buildHomeListSortMenuItems } from "./home-list-filter-menu";

vi.mock("../../components/EnvironmentMachineSymbol", () => ({ ENVIRONMENT_MACHINE_SYMBOLS: {} }));

// JOCA: ordenacao-sidebar
it("offers the desktop's five orders for projects and for threads", () => {
  const picked: string[] = [];
  const [projects, threads] = buildHomeListSortMenuItems({
    projectSortOrder: "updated_at",
    threadSortOrder: "manual",
    onProjectSortOrderChange: (order) => picked.push(`project:${order}`),
    onThreadSortOrderChange: (order) => picked.push(`thread:${order}`),
  });
  const options = (group: typeof projects) =>
    group !== undefined && "items" in group
      ? group.items.map((item) => [item.id, "selected" in item && item.selected === true])
      : [];
  expect(options(projects)).toEqual([
    ["sort-projects:alphabetical", false],
    ["sort-projects:updated_at", true],
    ["sort-projects:working", false],
    ["sort-projects:manual", false],
    ["sort-projects:created_at", false],
  ]);
  expect(options(threads).find(([, selected]) => selected)).toEqual(["sort-threads:manual", true]);
  findAppBarMenuItem([projects!, threads!], "sort-threads:working")?.onPress();
  expect(picked).toEqual(["thread:working"]);
});
