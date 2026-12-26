import { createRef } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { PreviewChromeRow } from "~/components/preview/PreviewChromeRow";

import { render, stubGlobal } from "../../../test/render";

function desktopBridge() {
  return {
    listBookmarks: vi.fn(async () => ({
      version: 1,
      bar: [{ type: "url", id: "a", title: "GitHub", url: "https://github.com/" }],
      other: [],
    })),
    addBookmark: vi.fn(),
    editBookmark: vi.fn(),
    removeBookmark: vi.fn(),
    moveBookmark: vi.fn(),
    searchHistorico: vi.fn(async () => [
      { url: "https://github.com/", title: "GitHub", lastVisitAt: 2, visitCount: 3 },
      { url: "https://gitlab.com/", title: "GitLab", lastVisitAt: 1, visitCount: 1 },
    ]),
    listRecentHistorico: vi.fn(async () => []),
    removeHistoricoEntry: vi.fn(async () => undefined),
    clearHistorico: vi.fn(async () => undefined),
  };
}

const row = (onSubmit: (url: string) => void) => (
  <PreviewChromeRow
    url="https://example.com/"
    appUrl={null}
    loading={false}
    canGoBack={false}
    canGoForward={false}
    refreshDisabled={false}
    urlInputRef={createRef<HTMLInputElement>()}
    onBack={() => {}}
    onForward={() => {}}
    onRefresh={() => {}}
    onStopLoading={() => {}}
    onSubmit={onSubmit}
  />
);

describe("address bar suggestions", () => {
  it("lists bookmarks before history and opens the highlighted row with Enter", async () => {
    using _bridge = stubGlobal("jocaDesktop", desktopBridge());
    const onSubmit = vi.fn();
    await using _screen = await render(row(onSubmit));
    await userEvent.click(page.getByPlaceholder("Search or enter URL"));
    await userEvent.keyboard("git");

    await expect.element(page.getByRole("option", { name: /GitLab/ })).toBeVisible();
    expect(
      page
        .getByRole("option")
        .elements()
        .map((option) => option.textContent),
    ).toEqual(["GitHubgithub.com/", "GitLabgitlab.com/"]);

    await userEvent.keyboard("{ArrowDown}{ArrowDown}{Enter}");
    expect(onSubmit).toHaveBeenCalledWith("https://gitlab.com/");
  });

  it("keeps free-text Enter and closes the list with Escape", async () => {
    using _bridge = stubGlobal("jocaDesktop", desktopBridge());
    const onSubmit = vi.fn();
    await using _screen = await render(row(onSubmit));
    const input = page.getByPlaceholder("Search or enter URL");
    await userEvent.click(input);
    await userEvent.keyboard("git");
    await expect.element(page.getByRole("listbox")).toBeVisible();

    await userEvent.keyboard("{Escape}");
    await expect.element(page.getByRole("listbox")).not.toBeInTheDocument();
    await expect.element(input).toHaveFocus();

    await userEvent.keyboard("{Enter}");
    expect(onSubmit).toHaveBeenCalledWith("git");
  });
});
