// Joca Studio T3 — A2: linha compacta no cabeçalho do chat (máquina, branch, PR) que abre e fecha
// o cartão de detalhes. Só lê o que o cliente já tem em memória: nenhum pedido novo ao servidor.
import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import {
  threadPullRequestUpdatedAtMs,
  visibleThreadPullRequests,
} from "@t3tools/shared/threadPullRequests";
import { useGT } from "gt-react";
import { GitBranchIcon } from "lucide-react";
import { useRef, type MouseEvent as ReactMouseEvent } from "react";

import { EnvironmentMachineIcon } from "../../components/EnvironmentMachineIcon";
import { resolvePullRequestState } from "../../components/pullRequest/pullRequestPresentation";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../components/ui/tooltip";
import { shortcutLabelForCommand } from "../../keybindings";
import { cn } from "../../lib/utils";
import {
  selectActiveRightPanel,
  selectThreadPanelOpen,
  useRightPanelStore,
} from "../../rightPanelStore";
import { useQuietThreadShell } from "../../state/entities";
import { useEnvironment, useEnvironmentMachines } from "../../state/environments";
import { primaryServerKeybindingsAtom } from "../../state/server";

const THREAD_PANEL_TOGGLE_SELECTOR = "[data-thread-panel-toggle] button";

export function ThreadContextLine({
  environmentId,
  threadId,
  isServerThread,
}: {
  environmentId: EnvironmentId;
  threadId: ThreadId;
  isServerThread: boolean;
}) {
  const gt = useGT();
  const threadRef = scopeThreadRef(environmentId, threadId);
  const environment = useEnvironment(environmentId);
  const machine = useEnvironmentMachines().get(environmentId) ?? "server";
  const shell = useQuietThreadShell(isServerThread ? threadRef : null);
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const shortcutLabel = shortcutLabelForCommand(keybindings, "threadPanel.toggle");
  const popoverOpenAtPress = useRef(false);

  const pullRequest =
    visibleThreadPullRequests(shell?.pullRequests ?? [])
      .filter((link) => link.snapshot !== null)
      .toSorted(
        (left, right) => threadPullRequestUpdatedAtMs(right) - threadPullRequestUpdatedAtMs(left),
      )
      .at(0) ?? null;
  const pullRequestState = pullRequest?.snapshot
    ? resolvePullRequestState({
        state: pullRequest.snapshot.state,
        isDraft: pullRequest.snapshot.isDraft,
      })
    : null;
  const branch = shell?.branch ?? null;
  const description = [
    environment?.label,
    branch,
    pullRequest && pullRequestState
      ? `PR #${pullRequest.number} ${pullRequestState.label.toLowerCase()}`
      : null,
  ]
    .filter(Boolean)
    .join(", ");
  const pullRequestSummary =
    pullRequest?.snapshot && pullRequestState
      ? `PR #${pullRequest.number} - ${pullRequestState.label}: ${pullRequest.snapshot.title}. `
      : null;

  if (!environment && !branch && !pullRequest) return null;

  const readPopoverOpen = () =>
    selectThreadPanelOpen(
      useRightPanelStore.getState().threadPanelVisibilityByThreadKey,
      threadRef,
      "popover",
    );
  // Reuses the T3 "Toggle thread details" control, so inline and popover cards and focus behave
  // the same. An open popover already closed on this press's outside click: do not reopen it.
  const toggleDetails = (event: ReactMouseEvent<HTMLButtonElement>) => {
    const closedByThisPress = event.detail !== 0 && popoverOpenAtPress.current;
    popoverOpenAtPress.current = false;
    if (closedByThisPress) return;
    const scope = event.currentTarget.closest("[data-chat-column]")?.parentElement;
    const toggle = scope?.querySelector<HTMLElement>(THREAD_PANEL_TOGGLE_SELECTOR);
    if (toggle) {
      toggle.click();
      return;
    }
    // The T3 control moved or was renamed: still toggle this thread's card through the store, so the
    // line never does nothing in silence. With the right panel open the card shows as a popover.
    console.warn("[joca] thread details toggle not found; using the right panel store directly");
    const store = useRightPanelStore.getState();
    const rightPanelOpen = selectActiveRightPanel(store.byThreadKey, threadRef) !== null;
    store.toggleThreadPanel(threadRef, rightPanelOpen ? "popover" : "inline");
  };

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            aria-label={gt`Toggle thread details: ${{ description }}`}
            data-joca-thread-context-line
            onPointerDown={() => {
              popoverOpenAtPress.current = readPopoverOpen();
            }}
            onClick={toggleDetails}
            className="inline-flex min-w-0 max-w-[45%] shrink max-sm:hidden cursor-pointer items-center gap-1.5 rounded-md px-1.5 py-0.5 text-muted-foreground text-xs transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          />
        }
      >
        <EnvironmentMachineIcon kind={machine} className="size-3.5 shrink-0" aria-hidden />
        {environment ? (
          <span data-joca-sem-traducao className="min-w-0 truncate">
            {environment.label}
          </span>
        ) : null}
        {branch ? (
          <>
            <GitBranchIcon className="size-3.5 shrink-0" aria-hidden />
            <span data-joca-sem-traducao className="min-w-0 truncate font-mono">
              {branch}
            </span>
          </>
        ) : null}
        {pullRequest && pullRequestState ? (
          <span
            aria-hidden
            className={cn(
              "size-2 shrink-0 rounded-full bg-current",
              pullRequestState.toneClassName,
            )}
          />
        ) : null}
      </TooltipTrigger>
      <TooltipPopup side="bottom">
        {pullRequestSummary ? <span data-joca-sem-traducao="">{pullRequestSummary}</span> : null}
        {shortcutLabel
          ? gt`Toggle thread details (${{ shortcut: shortcutLabel }})`
          : gt`Toggle thread details`}
      </TooltipPopup>
    </Tooltip>
  );
}
