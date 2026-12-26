import { type JocaAssistant, JocaAssistantsSnapshot, WS_METHODS } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import type { Atom } from "effect/reactivity";

import type { EnvironmentConnectionPhase } from "../connection/presentation.ts";
import type { EnvironmentRegistry } from "../connection/registry.ts";
import { EnvironmentSupervisor } from "../connection/supervisor.ts";
import { subscribe, subscriptionRetryDelay } from "../rpc/client.ts";
import { persistQuery } from "./queryPersistence.ts";
import { createEnvironmentSubscriptionAtomFamily } from "./runtime.ts";

/** Why a connected machine can't say which assistants it has. */
export type JocaAssistantsProblem = "old-version" | "unreadable";

export interface JocaAssistantsReading {
  /** The last list this device saw, also from an earlier launch. Null: it never saw one. */
  readonly snapshot: JocaAssistantsSnapshot | null;
  /** Set while the list can't be read. The snapshot, if any, is the one from before. */
  readonly problem: JocaAssistantsProblem | null;
}

const kept = persistQuery(JocaAssistantsSnapshot);
const KEPT_KEY = "joca:assistants";
const RETRY_DELAY = "1 second";

/** A server from before assistants dies on the method (effect RpcServer); asking again is useless. */
export const isUnknownMethod = (cause: Cause.Cause<unknown>) =>
  cause.reasons.some((reason) => {
    if (!Cause.isDieReason(reason)) return false;
    const { defect } = reason;
    const message = Predicate.hasProperty(defect, "message") ? defect.message : defect;
    return typeof message === "string" && message.startsWith("Unknown request tag");
  });

/** One machine's assistants. It never fails: a failure is a reading too, and the next try follows. */
export const followJocaAssistants = Stream.unwrap(
  Effect.gen(function* () {
    const { environmentId } = (yield* EnvironmentSupervisor).target;
    const problems = yield* Queue.unbounded<JocaAssistantsProblem>();
    const again = yield* Queue.unbounded<void>();
    let defects = 0;
    const first: JocaAssistantsReading = {
      snapshot: Option.getOrNull(yield* kept.load(environmentId, KEPT_KEY)),
      problem: null,
    };
    const live = subscribe(
      WS_METHODS.jocaAssistantsSubscribe,
      {},
      {
        onExpectedFailure: () => Queue.offer(problems, "unreadable"),
        retryExpectedFailureAfter: RETRY_DELAY,
        onDefect: Effect.fn("JocaAssistants.onDefect")(function* (cause) {
          if (isUnknownMethod(cause)) {
            yield* Queue.offer(problems, "old-version");
            return;
          }
          yield* Queue.offer(problems, "unreadable");
          // A defect parks the subscription; the other failures already try again by themselves.
          if (!Cause.hasDies(cause)) return;
          yield* Effect.sleep(subscriptionRetryDelay(RETRY_DELAY, defects++));
          yield* Queue.offer(again, undefined);
        }),
        resubscribe: Stream.fromQueue(again),
      },
    ).pipe(
      Stream.tap((snapshot) => {
        defects = 0;
        return kept.save(environmentId, KEPT_KEY, snapshot);
      }),
    );
    return Stream.merge(live, Stream.fromQueue(problems)).pipe(
      Stream.scan(
        () => first,
        (previous, next): JocaAssistantsReading =>
          typeof next === "string"
            ? { snapshot: previous.snapshot, problem: next }
            : { snapshot: next, problem: null },
      ),
    );
  }),
);

/** The assistants of each machine, kept on the device. Each app builds it once. */
export const createJocaAssistantsReadingAtoms = <R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) =>
  createEnvironmentSubscriptionAtomFamily(runtime, {
    label: "environment-data:joca:assistants:reading",
    subscribe: (_input: Record<string, never>) => followJocaAssistants,
  });

/** What to tell the person about a machine besides its assistants. Null: there is nothing to say. */
export type JocaMachineNotice =
  | "connecting"
  | "off"
  | "loading"
  | JocaMachineRefusal
  | JocaAssistantsProblem;

/** The machine turns this device away, and waiting won't change it. */
export type JocaMachineRefusal = "refused-version" | "refused-access";

/** How a machine is reached. An enabled one that never tried yet is about to connect. */
export interface JocaMachineConnection {
  readonly connectionState: EnvironmentConnectionPhase;
  readonly isEnabled: boolean;
}

export const isJocaMachineRefusal = (
  notice: JocaMachineNotice | null,
): notice is JocaMachineRefusal => notice?.startsWith("refused-") === true;

const refusal = ({ connectionState }: JocaMachineConnection): JocaMachineRefusal | null => {
  if (connectionState === "unsupported") return "refused-version";
  return connectionState === "error" ? "refused-access" : null;
};

/** The first connection of this launch; one that was lost and is being tried again counts as off. */
const isStarting = ({ connectionState, isEnabled }: JocaMachineConnection) =>
  connectionState === "connecting" || (connectionState === "available" && isEnabled);

export function jocaMachineNotice(
  machine: JocaMachineConnection,
  reading: JocaAssistantsReading | null,
): JocaMachineNotice | null {
  if (machine.connectionState === "connected") {
    if (reading?.problem != null) return reading.problem;
    return reading?.snapshot == null ? "loading" : null;
  }
  const refused = refusal(machine);
  if (refused !== null) return refused;
  if (reading?.snapshot != null) return null;
  return isStarting(machine) ? "connecting" : "off";
}

export type JocaAssistantFolder = Pick<
  JocaAssistant,
  "id" | "state" | "projectId" | "mainThreadId"
>;

/** While it is being created only its folder, named after its id, says whose project it is. */
export const isJocaAssistantProject = (
  assistant: Pick<JocaAssistantFolder, "id" | "projectId">,
  project: { readonly id: string; readonly workspaceRoot: string },
): boolean =>
  assistant.projectId === null
    ? project.workspaceRoot.split(/[\\/]/).at(-1) === assistant.id
    : assistant.projectId === project.id;

/**
 * Whether the chats in an assistant's folder can be listed with the others. They wait while the
 * permanent one may still be named, so it never flashes. Once nothing is coming (the machine is
 * off, or its list can't be read) they are listed, or nothing would lead to them.
 */
export function jocaFolderChatsAreListed(
  notice: JocaMachineNotice | null,
  assistants: ReadonlyArray<JocaAssistantFolder> | null,
  project: { readonly id: string; readonly workspaceRoot: string },
): boolean {
  if (assistants === null)
    return notice !== null && notice !== "loading" && notice !== "connecting";
  return !assistants.some(
    (assistant) => assistant.mainThreadId === null && isJocaAssistantProject(assistant, project),
  );
}
