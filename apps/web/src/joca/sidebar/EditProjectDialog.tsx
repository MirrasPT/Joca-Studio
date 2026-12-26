// Joca Studio — A7.5: «Editar projeto» a partir da pasta na barra, como o `EditScopeModal` antigo.
// Nome, pasta e ícone/cor, que o T3 já guarda (`project.update`): nada fica do nosso lado. O resto
// (scripts, arquivar, apagar) fica na página do T3, «Mais definições». Manda só o que mudou.

import { T, Var, useGT, useMessages } from "gt-react";
import { AuthOrchestrationOperateScope, type ProjectIconOverride } from "@t3tools/contracts";
import { mapAtomCommandResult } from "@t3tools/client-runtime/state/runtime";
import { useId, useState, type FormEvent } from "react";

import { ProjectFavicon } from "../../components/ProjectFavicon";
import { ProjectIconPickerDialog } from "../../components/settings/ProjectIconPickerDialog";
import { Button } from "../../components/ui/button";
import {
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogTitle,
} from "../../components/ui/dialog";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import { reportProjectFailure, useProjectGroupUpdate } from "../../hooks/useProjectGroupUpdate";
import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";
import { projectEnvironment } from "../../state/projects";
import { useEnvironmentsWithScope } from "../../state/session";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { textoDoEcra } from "../i18n/texto";
import { FolderField } from "./FolderField";

function sameIcon(left: ProjectIconOverride | null, right: ProjectIconOverride | null): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

export function EditProjectDialogBody(props: {
  readonly group: SidebarProjectSnapshot;
  readonly onClose: () => void;
  readonly onMoreSettings: (group: SidebarProjectSnapshot) => void;
}) {
  const { group } = props;
  const m = useMessages();
  const gt = useGT();
  const nameId = useId();
  // A project grouped from several checkouts has one folder per checkout: those stay in settings.
  const single = group.memberProjects.length === 1 ? group.memberProjects[0]! : null;
  const initialIcon = group.projectIcon ?? null;
  const [name, setName] = useState(group.displayName);
  const [folder, setFolder] = useState(single?.workspaceRoot ?? "");
  const [icon, setIcon] = useState<ProjectIconOverride | null>(initialIcon);
  const [iconPickerOpen, setIconPickerOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const editable = useEnvironmentsWithScope(group.memberProjects, AuthOrchestrationOperateScope);
  const canEdit = group.memberProjects.every((member) => editable.has(member.environmentId));
  const { updateProjectGroup } = useProjectGroupUpdate();
  const updateProject = useOrchestrationCommand(projectEnvironment.update, {
    reportFailure: false,
  });

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving) return;
    setProblem(null);
    const title = name.trim();
    const workspaceRoot = folder.trim();
    if (title === "") {
      setProblem("The name can’t be empty.");
      return;
    }
    if (single !== null && workspaceRoot === "") {
      setProblem("The folder can’t be empty.");
      return;
    }
    const titleChanged = title !== group.displayName;
    const iconChanged = !sameIcon(icon, initialIcon);
    const folderChanged = single !== null && workspaceRoot !== single.workspaceRoot;
    if (!titleChanged && !iconChanged && !folderChanged) {
      setProblem("Nothing changed: there’s nothing to save.");
      return;
    }
    setSaving(true);
    // Each write reports its own failure as a toast; the dialog stays open on the first one.
    if (titleChanged || iconChanged) {
      const result = await updateProjectGroup(
        group.memberProjects,
        {
          ...(titleChanged ? { title } : {}),
          ...(iconChanged ? { projectIcon: icon } : {}),
        },
        textoDoEcra("Couldn’t save the project"),
      );
      if (result._tag === "Failure") {
        setSaving(false);
        setProblem(
          "T3 refused the change. The reason is in the notice, in the corner of the screen.",
        );
        return;
      }
    }
    if (folderChanged && single !== null) {
      const result = mapAtomCommandResult(
        await updateProject({
          environmentId: single.environmentId,
          input: { projectId: single.id, workspaceRoot },
        }),
        () => undefined,
      );
      if (result._tag === "Failure") {
        reportProjectFailure(gt`Couldn’t change the folder`, result, m);
        setSaving(false);
        setProblem(
          "T3 refused the new folder. The reason is in the notice, in the corner of the screen.",
        );
        return;
      }
    }
    setSaving(false);
    props.onClose();
  };

  return (
    <>
      <form className="contents" onSubmit={(event) => void submit(event)}>
        <DialogHeader>
          <DialogTitle>
            <T>
              Edit <Var>{group.displayName}</Var>
            </T>
          </DialogTitle>
          <DialogDescription>
            <T>The project’s name, folder and icon.</T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="flex flex-col gap-2">
            <Label htmlFor={nameId}>
              <T>Name</T>
            </Label>
            <Input
              id={nameId}
              nativeInput
              autoFocus
              value={name}
              onChange={(event) => setName(event.currentTarget.value)}
              autoComplete="off"
            />
          </div>
          {single !== null ? (
            <FolderField
              value={folder}
              onChange={setFolder}
              hint={gt`Changing the folder doesn’t touch the files: it only changes where the project points.`}
            />
          ) : (
            <p className="text-xs text-muted-foreground">
              <T>
                This project groups <Var>{group.memberProjects.length}</Var> folders (machines or
                copies): change the folders in "More settings".
              </T>
            </p>
          )}
          <div className="flex flex-col gap-2">
            <span className="text-sm font-medium">
              <T>Icon and color</T>
            </span>
            <div className="flex items-center gap-3">
              <ProjectFavicon
                project={{ ...group, projectIcon: icon }}
                className="size-6 shrink-0"
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setIconPickerOpen(true)}
              >
                <T>Change icon…</T>
              </Button>
              {icon !== null ? (
                <Button type="button" variant="ghost" size="sm" onClick={() => setIcon(null)}>
                  <T>Use automatic</T>
                </Button>
              ) : null}
            </div>
          </div>
          {!canEdit ? (
            <p role="alert" className="text-sm text-destructive-foreground">
              <T>This connection can’t change this project.</T>
            </p>
          ) : null}
          {problem !== null ? (
            <p role="alert" className="text-sm text-destructive-foreground">
              {problem}
            </p>
          ) : null}
        </DialogPanel>
        <DialogFooter>
          <Button
            type="button"
            variant="ghost"
            className="sm:me-auto"
            onClick={() => {
              props.onClose();
              props.onMoreSettings(group);
            }}
          >
            <T>More settings</T>
          </Button>
          <Button type="button" variant="outline" onClick={props.onClose}>
            <T>Cancel</T>
          </Button>
          <Button type="submit" disabled={saving || !canEdit}>
            {saving ? gt`Saving…` : gt`Save`}
          </Button>
        </DialogFooter>
      </form>
      {/* Outside the form: the picker's own Save button must not submit this one. */}
      <ProjectIconPickerDialog
        current={icon}
        projectName={name.trim() === "" ? group.displayName : name.trim()}
        open={iconPickerOpen}
        onOpenChange={setIconPickerOpen}
        onSelect={setIcon}
      />
    </>
  );
}
