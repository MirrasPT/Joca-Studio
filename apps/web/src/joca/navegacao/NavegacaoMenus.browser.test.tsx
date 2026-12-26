import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { expect, it, onTestFinished, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

const environmentId = EnvironmentId.make("environment-local");

const chat = (id: string, title: string, day: number) => ({
  environmentId,
  id: ThreadId.make(id),
  projectId: "card",
  title,
  createdAt: `2026-11-${String(day).padStart(2, "0")}T09:00:00.000Z`,
  updatedAt: `2026-11-${String(day).padStart(2, "0")}T09:00:00.000Z`,
  latestUserAuthoredMessageAt: `2026-11-${String(day).padStart(2, "0")}T09:00:00.000Z`,
  archivedAt: null,
  settledOverride: null,
  snoozedUntil: null,
  snoozedAt: null,
  hasPendingApprovals: false,
  hasPendingUserInput: false,
  latestRun: null,
  runtime: null,
  lineage: { rootThreadId: ThreadId.make(id), parentThreadId: null, relationshipToParent: null },
});

const chats = vi.hoisted(() => ({ list: [] as unknown[] }));
vi.mock(import("../../state/entities"), async (importOriginal) => ({
  ...(await importOriginal()),
  useVisibleThreadShells: (() => chats.list) as never,
  useDelegatedUnderParent: () => new Set<string>(),
}));
vi.mock(import("../../hooks/useSidebarProjectGroups"), () => ({
  useSidebarProjectGroups: (() => [
    {
      projectKey: "card",
      displayName: "Card",
      environmentId: "environment-local",
      id: "card",
      workspaceRoot: "/card",
      pinned: false,
      archived: false,
      memberProjectRefs: [{ environmentId: "environment-local", projectId: "card" }],
    },
  ]) as never,
}));

import { render } from "../../../test/render";
import { ToastProvider, toastManager } from "../../components/ui/toast";
import { JocaProjectSwitcher, JocaThreadSwitcher } from "./NavegacaoMenus";

it("filters the project's threads by keyboard and opens the first match on Enter", async () => {
  chats.list = [
    chat("thread-atual", "Explorar repositório", 9),
    ...Array.from({ length: 7 }, (_, index) =>
      chat(`thread-${index}`, `Tarefa ${index}`, index + 1),
    ),
    chat("thread-farol", "Rever o Farol", 8),
  ];
  const onNewThread = vi.fn();
  await using screen = await render(
    <JocaThreadSwitcher
      project={{ environmentId, id: "card" } as never}
      threadRef={scopeThreadRef(environmentId, ThreadId.make("thread-atual"))}
      title="Explorar repositório"
      onNewThread={onNewThread}
    />,
  );
  await screen.getByRole("button", { name: "Switch chat: Explorar repositório" }).click();
  const search = screen.getByRole("textbox", { name: "Search chats" });
  await expect.element(search).toHaveFocus();
  await expect
    .element(screen.getByRole("menuitemradio", { name: "Explorar repositório" }))
    .toHaveAttribute("aria-checked", "true");

  await userEvent.keyboard("farol");
  await expect
    .element(screen.getByRole("menuitemradio", { name: "Tarefa 0" }))
    .not.toBeInTheDocument();
  await userEvent.keyboard("{Enter}");

  await vi.waitFor(() =>
    expect(screen.router?.state.location.pathname).toBe("/environment-local/thread-farol"),
  );
  expect(onNewThread).not.toHaveBeenCalled();
});

it.each([
  ["en", "Could not start chat"],
  ["pt-PT", "Não foi possível iniciar o chat"],
])("says in %s that the chat of another project did not start", async (locale, titulo) => {
  chats.list = [];
  onTestFinished(() => toastManager.close());
  await using screen = await render(
    <ToastProvider>
      <JocaProjectSwitcher
        project={{ environmentId, id: "other", workspaceRoot: "/other" } as never}
        label="Other"
      />
    </ToastProvider>,
    { locale },
  );
  vi.spyOn(screen.router!, "navigate").mockRejectedValue(new Error("boom"));
  await screen.getByRole("button", { name: /Other$/ }).click();
  await screen.getByRole("menuitemradio", { name: "Card" }).click();
  await vi.waitFor(() =>
    expect(document.querySelector('[data-slot="toast-title"]')?.textContent).toBe(titulo),
  );
});
