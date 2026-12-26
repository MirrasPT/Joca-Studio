import { useSyncExternalStore } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import { act, render } from "../../../test/render";
import { FoldedSettingsSection } from "./FoldedSettingsSection";
import { SettingsBreadcrumb } from "./SettingsBreadcrumb";

const state = vi.hoisted(() => ({
  searchTargetId: null as string | null,
  listeners: new Set<() => void>(),
}));

vi.mock(import("./settingsLayout"), async (original) => ({
  ...(await original()),
  useSettingsSearchTargetId: () =>
    useSyncExternalStore(
      (listener) => {
        state.listeners.add(listener);
        return () => state.listeners.delete(listener);
      },
      () => state.searchTargetId,
    ),
}));

function setSearchTarget(id: string | null) {
  state.searchTargetId = id;
  for (const listener of state.listeners) listener();
}

describe("FoldedSettingsSection", () => {
  it("reopens on a repeat jump after the user folded it", async () => {
    setSearchTarget(null);
    await using screen = await render(
      <FoldedSettingsSection id="advanced" title="Advanced">
        <div>Folded body</div>
      </FoldedSettingsSection>,
    );
    const trigger = screen.getByRole("button", { name: "Advanced" });
    await expect.element(trigger).toHaveAttribute("aria-expanded", "false");

    await act(() => setSearchTarget("advanced"));
    await expect.element(trigger).toHaveAttribute("aria-expanded", "true");
    await act(() => setSearchTarget(null));

    await trigger.click();
    await expect.element(trigger).toHaveAttribute("aria-expanded", "false");

    await act(() => setSearchTarget("advanced"));
    await expect.element(trigger).toHaveAttribute("aria-expanded", "true");
  });
});

it("keeps the open group's name whole in a phone's settings header", async () => {
  await page.viewport(390, 844);
  // The width left of the icon rail, with the header's three buttons.
  await using _ = await render(
    <header className="flex w-[338px] items-center gap-3 ps-5 pe-2">
      <SettingsBreadcrumb pathname="/settings/machines" />
      <span className="size-7 shrink-0" />
      <span className="ms-auto h-7 w-15 shrink-0" />
    </header>,
  );
  const title = page.getByText("Machines and phone").element();
  expect(title.scrollWidth).toBeLessThanOrEqual(title.clientWidth);
});
