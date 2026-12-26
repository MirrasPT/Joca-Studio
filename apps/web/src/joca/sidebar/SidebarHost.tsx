// Joca Studio — A7: o que a barra por pastas monta uma vez — os diálogos de projeto (criar e
// editar) e a ligação do apagar e do arquivar rápidos (D-PAINEL) ao `deleteThread` e ao
// `archiveThread` do T3. O `Sidebar.tsx` monta isto numa linha, só no modo por pastas; fora dele
// nada disto existe e o T3 fica igual.

import type { ScopedThreadRef } from "@t3tools/contracts";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import { useGT } from "gt-react";
import { useLayoutEffect, useState } from "react";

import { Dialog, DialogPopup } from "../../components/ui/dialog";
import { stackedThreadToast, toastManager } from "../../components/ui/toast";
import { useStableCallback } from "../../hooks/useStableCallback";
import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";
import {
  closeJocaProjectDialog,
  setJocaArchiveThread,
  setJocaDeleteThread,
  useJocaProjectDialog,
} from "./barStore";
import { CreateProjectDialogBody } from "./CreateProjectDialog";
import { EditProjectDialogBody } from "./EditProjectDialog";
import { textoDoEcra } from "~/joca/i18n/texto";

export function JocaSidebarHost(props: {
  readonly confirmThreadDeletion: (
    targets: ReadonlyArray<ScopedThreadRef>,
    question: ReadonlyArray<string>,
    ask: boolean,
  ) => Promise<boolean>;
  readonly deleteThread: (
    threadRef: ScopedThreadRef,
  ) => Promise<AtomCommandResult<unknown, unknown>>;
  readonly archiveThread: (
    threadRef: ScopedThreadRef,
  ) => Promise<AtomCommandResult<unknown, unknown>>;
  readonly openProjectSettings: (group: SidebarProjectSnapshot) => void;
}) {
  const gt = useGT();
  const dialog = useJocaProjectDialog();
  // The closing popup keeps drawing the last dialog through its exit animation.
  const [shown, setShown] = useState(dialog);
  if (dialog !== null && dialog !== shown) setShown(dialog);
  // The T3 hands a new delete function each render; the registered one calls the latest.
  const deleteThread = useStableCallback(props.deleteThread);
  const confirmDeletion = useStableCallback((threadRef: ScopedThreadRef) =>
    // The second click already confirmed the chat itself, so this asks only when more goes with it.
    props.confirmThreadDeletion([threadRef], [gt`Delete this chat?`], false),
  );
  const archiveThread = useStableCallback(props.archiveThread);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers the T3 delete in the bar store while the folder sidebar is mounted
  useLayoutEffect(() => {
    setJocaDeleteThread(async (threadRef) => {
      if (!(await confirmDeletion(threadRef))) return;
      const result = await deleteThread(threadRef);
      if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
        const error = squashAtomCommandFailure(result);
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: gt`Failed to delete thread`,
            description:
              error instanceof Error ? textoDoEcra(error.message) : textoDoEcra(String(error)),
          }),
        );
      }
    });
    return () => setJocaDeleteThread(null);
  }, [confirmDeletion, deleteThread, gt]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- D-PAINEL: registers the T3 archive in the bar store while the folder sidebar is mounted
  useLayoutEffect(() => {
    setJocaArchiveThread(async (threadRef) => {
      const result = await archiveThread(threadRef);
      if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
        const error = squashAtomCommandFailure(result);
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: gt`Failed to archive thread`,
            description:
              error instanceof Error ? textoDoEcra(error.message) : textoDoEcra(String(error)),
          }),
        );
      }
    });
    return () => setJocaArchiveThread(null);
  }, [archiveThread, gt]);

  return (
    <Dialog
      open={dialog !== null}
      onOpenChange={(open) => {
        if (!open) closeJocaProjectDialog();
      }}
    >
      <DialogPopup className="w-full sm:w-[30rem]">
        {/* Keyed per opening, so each one starts from the project as it is now. */}
        {shown?.kind === "create" ? (
          <CreateProjectDialogBody key={shown.id} onClose={closeJocaProjectDialog} />
        ) : shown?.kind === "edit" ? (
          <EditProjectDialogBody
            key={shown.id}
            group={shown.group}
            onClose={closeJocaProjectDialog}
            onMoreSettings={props.openProjectSettings}
          />
        ) : null}
      </DialogPopup>
    </Dialog>
  );
}
