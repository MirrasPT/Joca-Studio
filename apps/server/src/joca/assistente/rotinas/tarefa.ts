// JOCA: ROT — de rascunho a tarefa agendada do T3.
import type {
  AssistantId,
  JocaRoutineDraft,
  ModelSelection,
  ProjectId,
  RuntimeMode,
  ScheduledTaskId,
  ScheduledTaskUpsertInput,
} from "@t3tools/contracts";

import type { ServerSettingsService } from "../../../serverSettings.ts";

/** What an assistant and its routines run with: nobody is there to answer. */
export const acessoTotal = ({
  managedPolicy,
}: Pick<ServerSettingsService["Service"], "managedPolicy">): RuntimeMode =>
  managedPolicy?.limits?.maxRuntimeMode ?? "full-access";

export const rascunhoParaTarefa = (
  draft: JocaRoutineDraft,
  options: {
    readonly projectId: ProjectId;
    readonly modelSelection: ModelSelection;
    readonly runtimeMode: RuntimeMode;
    readonly id?: ScheduledTaskId;
    /** Left out: a routine from before assistants. */
    readonly assistantId?: AssistantId | undefined;
    /** Left out: a new one, on. The seeded ones start off, and a change keeps what it was. */
    readonly enabled?: boolean;
    readonly workspaceStrategy?: ScheduledTaskUpsertInput["workspaceStrategy"];
    readonly interactionMode?: ScheduledTaskUpsertInput["interactionMode"];
  },
): ScheduledTaskUpsertInput => ({
  ...(options.id === undefined ? {} : { id: options.id, requireExisting: true }),
  title: draft.name,
  prompt: draft.instructions,
  enabled: options.enabled ?? true,
  schedule: draft.schedule,
  projectId: options.projectId,
  threadMode: "fresh_session",
  workspaceStrategy: options.workspaceStrategy ?? { type: "root" },
  modelSelection: options.modelSelection,
  runtimeMode: options.runtimeMode,
  interactionMode: options.interactionMode ?? "default",
  createdBy: "system",
  creationSource: "server",
  ...(options.assistantId === undefined
    ? {}
    : {
        assistantId: options.assistantId,
        // Unsaid on a change: it stays as it was. «Remind me» is said in the chat itself.
        delivery:
          draft.run ??
          (options.id !== undefined
            ? undefined
            : draft.schedule.type === "once"
              ? "message"
              : "bot"),
      }),
});
