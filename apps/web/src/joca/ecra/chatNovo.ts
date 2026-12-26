import type { JocaScreenNewChat } from "@t3tools/contracts";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";

import { useComposerDraftStore } from "~/composerDraftStore";
import { draftSendGroup } from "~/lib/draftThreadGroup";
import { readThreadShell } from "~/state/entities";
import { readWorktreeBaseBranch } from "~/worktreeRepositoryChoiceStore";
import type { JocaScreenTarget } from "./sessao";

/** How to start the chat the recording belongs to; `undefined` once the server has it. */
export function readNewChat(target: JocaScreenTarget): JocaScreenNewChat | undefined {
  const { environmentId, threadId, composer } = target;
  const ref = scopeThreadRef(environmentId, threadId);
  if (!composer || readThreadShell(ref)) return undefined;
  const drafts = useComposerDraftStore.getState();
  const draft = drafts.getDraftSessionByRef(ref);
  if (!draft) return undefined;
  const { projectId, branch, worktreePath } = draft;
  const plainProjectBaseRef = readWorktreeBaseBranch({ environmentId, id: projectId });
  const group = draftSendGroup(draft.group, environmentId);
  return {
    projectId,
    modelSelection: composer.modelSelection,
    runtimeMode: drafts.getComposerDraft(ref)?.runtimeMode ?? composer.runtimeMode,
    interactionMode: draft.interactionMode,
    workspaceStrategy: worktreePath
      ? { type: "existing_worktree", worktreePath, ...(branch ? { branch } : {}) }
      : draft.envMode === "worktree"
        ? {
            type: "worktree",
            ...(branch ? { baseRef: branch } : plainProjectBaseRef ? { plainProjectBaseRef } : {}),
            ...(draft.startFromOrigin ? { startFromOrigin: true } : {}),
            ...(draft.worktreeRepositories
              ? { repositories: draft.worktreeRepositories.map((path) => ({ path })) }
              : {}),
          }
        : { type: "root", ...(branch ? { branch } : {}) },
    ...(group ? { group } : {}),
  };
}
