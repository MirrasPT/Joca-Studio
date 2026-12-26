import {
  type EnvironmentId,
  type JocaAssistant,
  SCHEDULED_TASK_PROJECT_REMOVED,
  type ScheduledTask,
  type ScheduledTaskAssistantDelivery,
  type ScheduledTaskListResult,
  type ScheduledTaskSchedule,
  type ScheduledTaskUpsertInput,
  type ServerSettings,
  type ThreadId,
} from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";

export type RoutineOwner = Pick<JocaAssistant, "id" | "name" | "projectId">;

export interface RoutineGroup {
  /** Null: from before assistants, or its assistant was deleted. */
  readonly assistant: RoutineOwner | null;
  readonly tasks: ReadonlyArray<ScheduledTask>;
}

const soonestFirst = (left: ScheduledTask, right: ScheduledTask) =>
  Number(right.enabled) - Number(left.enabled) ||
  (left.nextRunAt ?? "9").localeCompare(right.nextRunAt ?? "9");

/** A machine without assistants keeps its one list, in the order it came. */
export function groupRoutines(
  tasks: ReadonlyArray<ScheduledTask>,
  assistants: ReadonlyArray<RoutineOwner>,
): ReadonlyArray<RoutineGroup> {
  if (assistants.length === 0) return tasks.length === 0 ? [] : [{ assistant: null, tasks }];
  const owners = new Set(assistants.map((assistant) => assistant.id));
  return [
    ...assistants.map((assistant) => ({
      assistant,
      // `filter` already copied it, and Hermes has no `toSorted`.
      tasks: tasks.filter((task) => task.assistantId === assistant.id).sort(soonestFirst),
    })),
    {
      assistant: null,
      tasks: tasks.filter(
        (task) => task.assistantId === undefined || !owners.has(task.assistantId),
      ),
    },
  ].filter((group) => group.tasks.length > 0);
}

/** Its project was removed, and the person has not turned it on since. */
export const turnedOffWithItsProject = (task: ScheduledTask): boolean =>
  !task.enabled && task.lastRunError === SCHEDULED_TASK_PROJECT_REMOVED;

/**
 * The chats a list can put away: only those a routine opened for its work. One of the person's own,
 * where a task also runs, stays where it is, and so does the chat a message goes to.
 */
const routineChats = (tasks: ReadonlyArray<ScheduledTask>): ReadonlyArray<ThreadId> =>
  tasks.flatMap((task) =>
    task.threadId === null || task.delivery === "message" || task.openedThread !== true
      ? []
      : [task.threadId],
  );

/** `<environmentId>:<threadId>` of those chats, on every machine this client knows. */
export const createRoutineChatsAtom = <E>(
  environments: Atom.Atom<ReadonlyArray<{ readonly environmentId: EnvironmentId }>>,
  tasksOf: (
    environmentId: EnvironmentId,
  ) => Atom.Atom<AsyncResult.AsyncResult<ScheduledTaskListResult, E>>,
) =>
  Atom.make((get): ReadonlySet<string> => {
    const chats = new Set<string>();
    for (const { environmentId } of get(environments)) {
      const list = AsyncResult.getOrElse(get(tasksOf(environmentId)), () => null);
      for (const id of routineChats(list?.tasks ?? [])) chats.add(`${environmentId}:${id}`);
    }
    return chats;
  }).pipe(
    // A run changes the list of tasks, and seldom their chats.
    Atom.withEquality<ReadonlySet<string>>(
      (a, b) => a.size === b.size && [...a].every((id) => b.has(id)),
    ),
    Atom.withLabel("joca:routines:chats"),
  );

/** «Remind me» is said in the chat itself; work is done apart and only its result comes back. */
export const routineDelivery = (
  chosen: ScheduledTaskAssistantDelivery | null | undefined,
  schedule: ScheduledTaskSchedule["type"],
): ScheduledTaskAssistantDelivery => chosen ?? (schedule === "once" ? "message" : "bot");

/** Changes only who it belongs to: the text, the hour and where it works stay the same. */
export const giveToAssistant = (
  task: ScheduledTask,
  assistant: RoutineOwner,
): ScheduledTaskUpsertInput => ({
  id: task.id,
  requireExisting: true,
  title: task.title,
  prompt: task.prompt,
  enabled: task.enabled,
  schedule: task.schedule,
  projectId: task.projectId,
  workspaceStrategy: task.workspaceStrategy,
  modelSelection: task.modelSelection,
  // It works alone from now on, so it asks until the person chooses otherwise.
  runtimeMode: "approval-required",
  interactionMode: task.interactionMode,
  assistantId: assistant.id,
  delivery: "bot",
});

/** The server makes a routine ask before it changes anything when it becomes a bot's. */
const becomesABot = (
  saved: ScheduledTask | null,
  assistantId: string | undefined,
  delivery: ScheduledTaskAssistantDelivery,
): boolean =>
  assistantId !== undefined &&
  delivery === "bot" &&
  (saved?.assistantId !== assistantId || saved.delivery !== "bot");

/** What an assistant's routine does alone: the assistant's to have, never picked per routine. */
export const ROUTINE_ASKS_FIRST =
  "It reads and prepares on its own. Before it sends, deletes, publishes or pays, it asks you.";

/**
 * `fixed`: it works in an assistant's folder or has a check, so there is nothing to choose. `new`: it
 * can be chosen once it is saved as the bot's.
 */
export const routinePermission = (input: {
  readonly saved: ScheduledTask | null;
  readonly assistantId: string | undefined;
  readonly delivery: ScheduledTaskAssistantDelivery;
  readonly projectId: string | null;
  readonly hasCheck: boolean;
  readonly assistants: ReadonlyArray<RoutineOwner>;
}): "fixed" | "new" | "chosen" => {
  if (input.hasCheck || input.assistants.some((item) => item.projectId === input.projectId)) {
    return "fixed";
  }
  return becomesABot(input.saved, input.assistantId, input.delivery) ? "new" : "chosen";
};

/** The zone to tell a server where the person is, or null when it knows already. */
export const zoneToTell = (
  settings: Pick<ServerSettings, "jocaRoutineTimeZone"> | null,
  device: string | undefined,
): string | null =>
  settings === null || !device || settings.jocaRoutineTimeZone === device ? null : device;

const canonicalZone = (zone: string): string => {
  try {
    return new Intl.DateTimeFormat("en", { timeZone: zone }).resolvedOptions().timeZone;
  } catch {
    return zone;
  }
};

/** The zone a form offers in place of the one its hour is read in, or null when it is the same. */
export const zoneToOffer = (
  current: string | undefined,
  device: string | undefined = Intl.DateTimeFormat().resolvedOptions().timeZone,
): string | null =>
  !current || !device || canonicalZone(current) === canonicalZone(device) ? null : device;

/** An alarm is only a text and an hour: the start of the text names it in the lists. */
export const alarmTitle = (text: string): string => {
  const line = text.trim().split("\n", 1)[0]?.trim() ?? "";
  const letters = [...line];
  return letters.length > 60 ? `${letters.slice(0, 59).join("").trimEnd()}…` : line;
};

/** Someone saved it elsewhere since this form opened. A run also touches it, and does not count. */
export const changedElsewhere = (opened: ScheduledTask, live: ScheduledTask): boolean =>
  opened.updatedAt !== live.updatedAt &&
  (opened.title !== live.title ||
    opened.prompt !== live.prompt ||
    opened.enabled !== live.enabled ||
    opened.delivery !== live.delivery ||
    JSON.stringify(opened.schedule) !== JSON.stringify(live.schedule));
