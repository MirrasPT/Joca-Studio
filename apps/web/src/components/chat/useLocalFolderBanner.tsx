// JOCA: MULTI-PC — the composer banner for a draft whose project has no folder on a machine.
// It shows when the draft asked for that machine in Run on, or by itself for this PC when no
// machine with a folder is on. Typing still works; sending waits until that machine has a
// folder or the draft moves to a machine that has one.
import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { canCreateProjectInEnvironment } from "@t3tools/client-runtime/operations/projects";
import {
  AuthSourceControlWriteScope,
  type EnvironmentId,
  type EnvironmentMachineKind,
  resolveEnvironmentMachineKind,
  type ScopedProjectRef,
} from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import { FolderIcon } from "lucide-react";
import { useState } from "react";

import type { DraftId } from "../../composerDraftStore";
import {
  cloneProjectHere,
  defaultLocalFolderPath,
  moveDraftToLocalFolder,
  projectCloneUrl,
  setLocalFolderRequested,
  useLocalFolderRequested,
} from "../../lib/localProjectFolder";
import { useEnvironments } from "../../state/environments";
import { environmentSummaries } from "../../state/presentation";
import { useEnvironmentsWithScope } from "../../state/session";
import { localEnvironmentIdAtom } from "../../state/primaryEnvironment";
import type { EnvironmentOption } from "../BranchToolbar.logic";
import { Button } from "../ui/button";
import { stackedThreadToast, toastManager } from "../ui/toast";
import type { ComposerBannerStackItem } from "./ComposerBannerStack";
import { LocalFolderDialog } from "./LocalFolderDialog";

export interface LocalFolderChoice {
  /** A connected machine without a folder for the project, offered in Run on. */
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly machine: EnvironmentMachineKind;
  readonly selected: boolean;
  readonly onSelect: () => void;
}

export function useLocalFolderBanner(input: {
  readonly draftId: DraftId | null;
  readonly activeProject: EnvironmentProject | null;
  readonly projectEnvironments: readonly EnvironmentOption[];
  readonly onUseMachine: (environmentId: EnvironmentId) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { draftId, activeProject, projectEnvironments } = input;
  const localEnvironmentId = useAtomValue(localEnvironmentIdAtom);
  const { environments } = useEnvironments();
  const canCloneOn = useEnvironmentsWithScope(environments, AuthSourceControlWriteScope);
  const connectedIds = useAtomValue(environmentSummaries.connectedEnvironmentIdsAtom);
  const requested = useLocalFolderRequested(draftId);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [cloning, setCloning] = useState(false);

  const hasFolder = new Set(projectEnvironments.map((env) => env.environmentId));
  if (activeProject) hasFolder.add(activeProject.environmentId);
  const missing =
    draftId === null || activeProject === null || activeProject.isScratch === true
      ? []
      : environments
          .filter(
            (environment) =>
              !hasFolder.has(environment.environmentId) &&
              environment.connection.phase === "connected" &&
              canCreateProjectInEnvironment(environment.connection.phase) &&
              environment.serverConfig !== null,
          )
          .toSorted(
            (a, b) =>
              Number(b.environmentId === localEnvironmentId) -
                Number(a.environmentId === localEnvironmentId) || a.label.localeCompare(b.label),
          );
  const machineOn =
    projectEnvironments.find((env) => connectedIds.includes(env.environmentId)) ?? null;
  // With no machine that has a folder on, this PC asks for one by itself.
  const shownEnvironment =
    missing.find((environment) => environment.environmentId === requested) ??
    (machineOn === null
      ? (missing.find((environment) => environment.environmentId === localEnvironmentId) ?? null)
      : null);

  const localFolderChoices: readonly LocalFolderChoice[] =
    draftId === null
      ? []
      : missing.map((environment) => ({
          environmentId: environment.environmentId,
          label:
            environment.environmentId === localEnvironmentId
              ? gt`This PC (no folder)`
              : gt`${{ machine: environment.label }} (no folder)`,
          machine: resolveEnvironmentMachineKind(environment.serverConfig),
          selected: environment.environmentId === shownEnvironment?.environmentId,
          onSelect: () => setLocalFolderRequested(draftId, environment.environmentId),
        }));

  if (!shownEnvironment || !activeProject || draftId === null) {
    return {
      localFolderBannerItem: null,
      localFolderSendBlockReason: null,
      localFolderDialog: null,
      localFolderChoices,
    };
  }

  const isThisPc = shownEnvironment.environmentId === localEnvironmentId;
  const target = { environmentId: shownEnvironment.environmentId, label: shownEnvironment.label };
  const name = activeProject.repositoryIdentity?.displayName ?? activeProject.title;
  const canClone =
    projectCloneUrl(activeProject) !== null && canCloneOn.has(shownEnvironment.environmentId);
  const done = (ref: ScopedProjectRef) => {
    setDialogOpen(false);
    moveDraftToLocalFolder(draftId, ref).catch((cause: unknown) => {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Could not move the draft to ${{ machine: target.label }}`,
          description: thrownErrorMessage(cause, m) ?? gt`An error occurred.`,
        }),
      );
    });
  };
  const cloneHere = async () => {
    setCloning(true);
    try {
      done(
        await cloneProjectHere({
          target,
          owner: activeProject,
          destinationPath: defaultLocalFolderPath(target.environmentId, activeProject),
        }),
      );
    } catch (cause) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Could not clone ${{ name }}`,
          description: thrownErrorMessage(cause, m) ?? gt`An error occurred.`,
        }),
      );
    }
    setCloning(false);
  };

  const localFolderBannerItem: ComposerBannerStackItem = {
    id: `local-folder:${activeProject.environmentId}:${activeProject.id}`,
    variant: "warning",
    icon: <FolderIcon />,
    title: gt`${{ name }} has no folder on ${{ machine: target.label }}`,
    description: canClone
      ? gt`Pick its folder on ${{ machine: target.label }}, or clone it there, to start the chat there.`
      : gt`This project has no git remote: copy its files to ${{ machine: target.label }} first (for example from Google Drive), then pick that folder.`,
    actions: (
      <>
        <Button size="xs" variant="ghost" onClick={() => setDialogOpen(true)}>
          <T>Choose folder</T>
        </Button>
        {canClone ? (
          <Button size="xs" variant="ghost" disabled={cloning} onClick={() => void cloneHere()}>
            {cloning ? gt`Starting…` : gt`Clone here`}
          </Button>
        ) : null}
        {machineOn ? (
          <Button
            size="xs"
            variant="ghost"
            onClick={() => {
              setLocalFolderRequested(draftId, null);
              input.onUseMachine(machineOn.environmentId);
            }}
          >
            {gt`Use on ${{ machine: machineOn.label }}`}
          </Button>
        ) : null}
      </>
    ),
  };

  return {
    localFolderBannerItem,
    localFolderSendBlockReason: gt`Choose a folder on ${{ machine: target.label }} first`,
    localFolderDialog: dialogOpen ? (
      <LocalFolderDialog
        target={target}
        owner={activeProject}
        isThisPc={isThisPc}
        onClose={() => setDialogOpen(false)}
        onReady={done}
      />
    ) : null,
    localFolderChoices,
  };
}
