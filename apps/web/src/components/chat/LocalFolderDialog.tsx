// JOCA: MULTI-PC — choosing a machine's folder for a project that so far lives on other
// machines. The folder is checked before the chat moves onto it: an empty folder can take
// a clone (or, without a git remote, needs the files copied first), and a folder holding
// another repository is named as such instead of being joined in silence.
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId, ScopedProjectRef } from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import { useState } from "react";

import { FolderField } from "../../joca/sidebar/FolderField";
import {
  checkLinkedRepository,
  checkLocalFolder,
  cloneProjectHere,
  defaultLocalFolderPath,
  linkLocalFolder,
  projectCloneUrl,
} from "../../lib/localProjectFolder";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";

type Phase =
  | { readonly kind: "idle" }
  | { readonly kind: "working" }
  | { readonly kind: "failed"; readonly reason: string }
  | { readonly kind: "empty" }
  | { readonly kind: "other-repository"; readonly ref: ScopedProjectRef; readonly known: boolean };

export function LocalFolderDialog(props: {
  readonly target: { readonly environmentId: EnvironmentId; readonly label: string };
  readonly owner: EnvironmentProject;
  /** Only this PC's folders can be picked with the desktop picker; another machine's are typed. */
  readonly isThisPc: boolean;
  readonly onClose: () => void;
  readonly onReady: (ref: ScopedProjectRef) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { target, owner } = props;
  const defaultPath = defaultLocalFolderPath(target.environmentId, owner);
  const [path, setPath] = useState(defaultPath);
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const canClone = projectCloneUrl(owner) !== null;
  const name = owner.repositoryIdentity?.displayName ?? owner.title;
  const working = phase.kind === "working";

  const run = async (action: () => Promise<Phase | ScopedProjectRef>) => {
    setPhase({ kind: "working" });
    try {
      const outcome = await action();
      if ("kind" in outcome) setPhase(outcome);
      else props.onReady(outcome);
    } catch (cause) {
      setPhase({
        kind: "failed",
        reason: thrownErrorMessage(cause, m) ?? gt`An error occurred.`,
      });
    }
  };

  const submitFolder = () =>
    run(async () => {
      const folder = path.trim();
      if (folder.length === 0) return { kind: "failed", reason: gt`Choose a folder.` };
      const check = await checkLocalFolder(target.environmentId, folder);
      if (check.kind === "unreadable") return { kind: "failed", reason: check.reason };
      if (check.kind === "empty") return { kind: "empty" };
      const ref = await linkLocalFolder({
        environmentId: target.environmentId,
        owner,
        path: folder,
      });
      const repository = await checkLinkedRepository(ref, owner);
      return repository === "same"
        ? ref
        : { kind: "other-repository", ref, known: repository === "different" };
    });

  const cloneInto = (destinationPath: string) =>
    run(() => cloneProjectHere({ target, owner, destinationPath }));

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !working) props.onClose();
      }}
    >
      <DialogPopup className="sm:max-w-lg">
        <form
          className="flex min-h-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            void submitFolder();
          }}
        >
          <DialogHeader>
            <DialogTitle>{gt`Folder for ${{ name }} on ${{ machine: target.label }}`}</DialogTitle>
            <DialogDescription>
              {canClone
                ? gt`Pick the folder that holds this project on ${{ machine: target.label }}, or an empty one to clone it into.`
                : gt`This project has no git remote. Copy its files to ${{ machine: target.label }} first (for example from Google Drive), then pick that folder.`}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-3">
              <FolderField
                value={path}
                onChange={(next) => {
                  setPath(next);
                  if (phase.kind !== "working") setPhase({ kind: "idle" });
                }}
                hint={
                  props.isThisPc
                    ? gt`An existing folder on this PC.`
                    : gt`The folder's path on ${{ machine: target.label }}, typed or pasted.`
                }
                localPicker={props.isThisPc}
              />
              {phase.kind === "failed" ? (
                <p role="alert" className="text-destructive-foreground text-sm">
                  {phase.reason}
                </p>
              ) : null}
              {phase.kind === "empty" ? (
                <div role="status" className="flex flex-col gap-2 text-sm">
                  <p>
                    {canClone
                      ? gt`This folder is empty. Clone ${{ name }} into it?`
                      : gt`This folder is empty. Copy the project's files into it first, then pick it again.`}
                  </p>
                  {canClone ? (
                    <div>
                      <Button type="button" size="sm" onClick={() => void cloneInto(path.trim())}>
                        <T>Clone into this folder</T>
                      </Button>
                    </div>
                  ) : null}
                </div>
              ) : null}
              {phase.kind === "other-repository" ? (
                <div role="status" className="flex flex-col gap-2 text-sm">
                  <p>
                    {phase.known
                      ? gt`This folder holds a different repository, not ${{ name }}.`
                      : gt`Could not confirm that this folder holds ${{ name }}.`}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {canClone ? (
                      <Button type="button" size="sm" onClick={() => void cloneInto(defaultPath)}>
                        {gt`Clone ${{ name }} to ${{ path: defaultPath }}`}
                      </Button>
                    ) : null}
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => props.onReady(phase.ref)}
                    >
                      <T>Use this folder anyway</T>
                    </Button>
                  </div>
                </div>
              ) : null}
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={working} onClick={props.onClose}>
              <T>Cancel</T>
            </Button>
            <Button type="submit" disabled={working}>
              {working ? gt`Checking…` : gt`Use this folder`}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
