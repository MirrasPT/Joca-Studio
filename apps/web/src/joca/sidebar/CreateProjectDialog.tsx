/* oxlint-disable t3code/no-untranslated-copy -- o texto deste ficheiro traduz-se pelo dicionário do JOCA (joca/i18n/pt-PT.json). */
// Joca Studio — A7.4: «Novo projeto» em dois campos, como o `CreateScopeModal` do Studio antigo.
// Nome (opcional: fica o nome da pasta) + pasta (seletor nativo no desktop, ou caminho escrito).
// Cria pelo comando do T3 (`projectEnvironment.create`, com `createWorkspaceRootIfMissing`: uma
// pasta que não existe é criada) e abre logo o 1.º chat do projeto, como a paleta do T3 faz.

import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { canCreateProjectInEnvironment } from "@t3tools/client-runtime/operations/projects";
import {
  findProjectByPath,
  inferProjectTitleFromPath,
  isExplicitRelativeProjectPath,
  resolveProjectPathForDispatch,
} from "@t3tools/client-runtime/state/projects";
import {
  isAtomCommandInterrupted,
  settlePromise,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import { useId, useState, type FormEvent } from "react";

import { getEnvironmentBrowsePlatform } from "../../components/CommandPalette.logic";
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
import { useNewThreadHandler } from "../../hooks/useHandleNewThread";
import { newProjectId } from "../../lib/utils";
import { useProjects } from "../../state/entities";
import { readEnvironment, usePrimaryEnvironmentId } from "../../state/environments";
import { projectEnvironment } from "../../state/projects";
import { readEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { FolderField } from "./FolderField";

function failureText(result: Parameters<typeof squashAtomCommandFailure>[0]): string {
  const error = squashAtomCommandFailure(result);
  return error instanceof Error && error.message.trim() !== "" ? error.message : String(error);
}

export function CreateProjectDialogBody(props: {
  readonly onClose: () => void;
  /** Stays where the person is, such as in the first-run guide, instead of opening its first chat. */
  readonly semAbrirChat?: boolean;
}) {
  const nameId = useId();
  const [name, setName] = useState("");
  const [folder, setFolder] = useState("");
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const environmentId = usePrimaryEnvironmentId();
  const projects = useProjects();
  const createProject = useAtomCommand(projectEnvironment.create, { reportFailure: false });
  const handleNewThread = useNewThreadHandler();

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving) return;
    setProblem(null);
    const raw = folder.trim();
    if (raw === "") {
      setProblem("The project folder is missing.");
      return;
    }
    if (isExplicitRelativeProjectPath(raw)) {
      setProblem("The path must be absolute (or start with ~/).");
      return;
    }
    if (
      environmentId === null ||
      !canCreateProjectInEnvironment(readEnvironment(environmentId)?.connection.phase)
    ) {
      setProblem("The local server isn’t connected: the project can’t be created right now.");
      return;
    }
    if (!readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) {
      setProblem("This connection can’t create projects.");
      return;
    }
    const platform = getEnvironmentBrowsePlatform(
      readEnvironment(environmentId)?.serverConfig?.environment.platform.os,
    );
    const workspaceRoot = resolveProjectPathForDispatch(raw, null, platform);
    const existing = findProjectByPath(
      projects.filter((project) => project.environmentId === environmentId),
      workspaceRoot,
    );
    if (existing) {
      setProblem(
        existing.archivedAt != null
          ? `This folder is already the project "${existing.title}", archived. Reopen it in the project settings.`
          : `This folder is already the project "${existing.title}".`,
      );
      return;
    }
    setSaving(true);
    const projectId = newProjectId();
    const created = await createProject({
      environmentId,
      input: {
        projectId,
        title: name.trim() === "" ? inferProjectTitleFromPath(workspaceRoot) : name.trim(),
        workspaceRoot,
        createWorkspaceRootIfMissing: true,
        defaultModelSelection: null,
      },
    });
    if (created._tag === "Failure") {
      setSaving(false);
      if (!isAtomCommandInterrupted(created)) {
        setProblem(failureText(created));
      }
      return;
    }
    props.onClose();
    if (props.semAbrirChat) return;
    // The project exists now; a failure to open its first chat does not undo it.
    await settlePromise(() => handleNewThread(scopeProjectRef(environmentId, projectId)));
  };

  return (
    <form className="contents" onSubmit={(event) => void submit(event)}>
      <DialogHeader>
        <DialogTitle>New project</DialogTitle>
        <DialogDescription>A name and the folder where the project lives.</DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <div className="flex flex-col gap-2">
          <Label htmlFor={nameId}>Name</Label>
          <Input
            id={nameId}
            nativeInput
            autoFocus
            value={name}
            onChange={(event) => setName(event.currentTarget.value)}
            placeholder="Takes the folder name if left empty"
            autoComplete="off"
          />
        </div>
        <FolderField
          value={folder}
          onChange={setFolder}
          hint="If the folder doesn’t exist yet, it is created."
        />
        {problem !== null ? (
          <p role="alert" className="text-sm text-destructive-foreground">
            {problem}
          </p>
        ) : null}
      </DialogPanel>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={props.onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={saving}>
          {saving ? "Creating…" : "Create project"}
        </Button>
      </DialogFooter>
    </form>
  );
}
