import {
  branchesWritten,
  mainBranchesChange,
  mainBranchesEntry,
} from "@t3tools/client-runtime/state/joca-github";
import type { EnvironmentId, JocaGithubProjectStatus } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { useId, useState } from "react";

import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
import { Label } from "~/components/ui/label";
import { Textarea } from "~/components/ui/textarea";
import { saveMainBranches, useGithubMachines } from "./rpc";

export function MainBranchesDialog(props: {
  readonly environmentId: EnvironmentId;
  readonly project: JocaGithubProjectStatus & { readonly repositoryKey: string };
  readonly onClose: () => void;
  readonly onSaved: () => void;
}) {
  const gt = useGT();
  const inputId = useId();
  const { project } = props;
  const [text, setText] = useState(project.protectedBranches.join("\n"));
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const machines = useGithubMachines();
  const branches = branchesWritten(text);
  const change = branches === null ? null : mainBranchesChange(project, branches, machines);

  const save = async () => {
    if (change === null) return;
    if (change.removed.length > 0 && !confirming) return setConfirming(true);
    setSaving(true);
    const result = await saveMainBranches(
      props.environmentId,
      mainBranchesEntry(project.repositoryKey, change.value, machines, new Date().toISOString()),
    );
    setSaving(false);
    if (result._tag === "Success" && result.value.refused.length === 0) {
      props.onSaved();
      return props.onClose();
    }
    // What was written stays, to try again.
    setConfirming(false);
    setError(result._tag === "Failure" ? result.error : gt`The list was not saved.`);
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) props.onClose();
      }}
    >
      <DialogPopup className="max-w-lg">
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {confirming ? gt`Stop protecting these branches?` : gt`Main branches`}
            </DialogTitle>
            <DialogDescription>
              {confirming
                ? gt`Agents will send or join to ${{ branches: change?.removed.join(", ") ?? "" }} without asking you.`
                : gt`The versions that count, like the one your site runs on. Agents ask you before they send or join anything to them.`}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="grid gap-2">
              <Label htmlFor={inputId}>
                <span data-joca-sem-traducao>{project.title}</span>
              </Label>
              <Textarea
                id={inputId}
                value={text}
                rows={4}
                disabled={saving || confirming}
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                aria-invalid={branches === null}
                aria-describedby={`${inputId}-help`}
                onChange={(event) => {
                  setText(event.target.value);
                  setError(null);
                }}
              />
              <p id={`${inputId}-help`} className="text-xs text-muted-foreground">
                {branches === null
                  ? gt`Write at least one branch name, exactly as it is on GitHub.`
                  : gt`More than one? Write one per line.`}
              </p>
              {error === null ? null : (
                <p role="alert" className="text-xs text-destructive">
                  {error}
                </p>
              )}
            </div>
          </DialogPanel>
          <DialogFooter variant="bare">
            <Button
              variant="outline"
              disabled={saving}
              onClick={() => (confirming ? setConfirming(false) : props.onClose())}
            >
              <T>Cancel</T>
            </Button>
            <Button
              type="submit"
              variant={confirming ? "destructive" : "default"}
              disabled={change === null || saving}
            >
              {confirming ? <T>Stop protecting</T> : <T>Save</T>}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
