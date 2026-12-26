import { createMemoryHistory } from "@tanstack/react-router";
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { ORCHESTRATION_V2_WS_METHODS } from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
// The route loads ChatView lazily; importing it here keeps its first transform out of the timeout.
import "~/components/ChatView";
import { DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import {
  ENVIRONMENT_ID,
  PROJECT_ID,
  answerRpc,
  dispatchedCommands,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { render } from "../../test/render";

vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

// JOCA: D-PAINEL (estes testes medem o painel com as omissões do T3, não as do Joca)
vi.mock(import("~/joca/esconder"), async (importOriginal) => ({
  ...(await importOriginal()),
  jocaThreadDetailsDefault: () => null,
}));

/** Records every call to `method` and leaves it pending, until disposed. */
function holdRpc(method: string) {
  const calls: unknown[] = [];
  const answer = answerRpc(method, (input: unknown) => {
    calls.push(input);
    return Effect.never;
  });
  return { calls, [Symbol.dispose]: () => answer[Symbol.dispose]() };
}

// A dictation still transcribing: Send queues until the test hands over the transcript.
const dictation = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  const state = {
    active: false,
    queued: [] as Array<(text: string) => void>,
    setActive: (active: boolean) => {
      state.active = active;
      for (const listener of listeners) listener();
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return state;
});
vi.mock(import("~/speech/useEnvironmentSpeechInput"), async (original) => {
  const [actual, React] = await Promise.all([original(), import("react")]);
  return {
    ...actual,
    useEnvironmentSpeechInput: (input: Parameters<typeof actual.useEnvironmentSpeechInput>[0]) => {
      const real = actual.useEnvironmentSpeechInput(input);
      const active = React.useSyncExternalStore(dictation.subscribe, () => dictation.active);
      if (!active) return real;
      return {
        ...real,
        blocksSubmission: true,
        submitAfterDictation: (submit: (text: string) => void) => {
          dictation.queued.push(submit);
        },
      };
    },
  };
});

it.each(["new", "existing"] as const)(
  "sends a dictation queued with Send once it transcribes after leaving a %s chat",
  async (kind) => {
    const thread = threadWithHistory(`dictation-${kind}`, 1);
    const other = threadWithHistory(`dictation-other-${kind}`, 1);
    using _environment = installFakeEnvironment(kind === "existing" ? [thread, other] : [other], {
      acceptCommands: true,
    });
    __setClientSettingsForTests({
      ...DEFAULT_CLIENT_SETTINGS,
      onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
    });
    const draftId = DraftId.make(`draft-dictation-${kind}`);
    if (kind === "new") {
      useComposerDraftStore
        .getState()
        .setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID), draftId, {
          threadId: thread.id,
        });
    }
    using launch = holdRpc(ORCHESTRATION_V2_WS_METHODS.launchThread);
    const router = getRouter(
      createMemoryHistory({
        initialEntries: [kind === "new" ? `/draft/${draftId}` : `/${ENVIRONMENT_ID}/${thread.id}`],
      }),
    );
    await router.load();
    await using _app = await render(<AppRoot router={router} />, { router: false });
    using _dictation = {
      [Symbol.dispose]: () => {
        dictation.setActive(false);
        dictation.queued.length = 0;
      },
    };
    const editor = page.getByTestId("composer-editor");
    await expect.element(editor).toBeVisible();
    await expect.element(page.getByText("render", { exact: true }).first()).toBeVisible();

    await userEvent.click(editor);
    await userEvent.keyboard("draft");
    await expect.element(editor).toHaveTextContent("draft");
    dictation.setActive(true);
    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() => expect(dictation.queued).toHaveLength(1));

    await router.navigate({ to: `/${ENVIRONMENT_ID}/${other.id}` });
    await expect.element(page.getByText(`Answer 0 for ${other.id}.`)).toBeVisible();
    dictation.setActive(false);
    // The session commits the transcript into the stored draft, then runs the queued Send.
    const storedTarget = kind === "new" ? draftId : scopeThreadRef(ENVIRONMENT_ID, thread.id);
    useComposerDraftStore.getState().setPrompt(storedTarget, "draft transcribed words");
    dictation.queued[0]!("draft transcribed words");

    await vi.waitFor(() => {
      if (kind === "new") {
        expect(JSON.stringify(launch.calls)).toContain("transcribed words");
      } else {
        expect(
          dispatchedCommands().filter(
            (command) =>
              command.type === "message.dispatch" &&
              command.threadId === thread.id &&
              JSON.stringify(command).includes("transcribed words"),
          ),
        ).toHaveLength(1);
      }
    });
    // Sent, so the chat it was dictated in does not keep the transcript in its composer.
    await vi.waitFor(() =>
      expect(useComposerDraftStore.getState().getComposerDraft(storedTarget)?.prompt ?? "").toBe(
        "",
      ),
    );
  },
);
