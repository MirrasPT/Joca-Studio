/** Joins the audio queue of this device to the machines it is connected to. */
import {
  type EnvironmentId,
  JocaAudioError,
  type JocaAudioChanged,
  resolveEnvironmentMachineKind,
  type ScopedThreadRef,
  WS_METHODS,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import { Atom, type AtomRegistry } from "effect/reactivity";

import type { EnvironmentPresentation } from "../connection/index.ts";
import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  foldJocaAudioUpdates,
  JOCA_AUDIO_CHECK_MS,
  type JocaAudioMachine,
  type JocaAudioPorts,
  JocaAudioQueue,
  type JocaAudioReply,
} from "./joca-audio.ts";
import type { EnvironmentThreadShell } from "./models.ts";
import {
  type AtomCommandResult,
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
  runAtomCommand,
  selectEnvironmentQueryData,
  squashAtomCommandFailure,
} from "./runtime.ts";

const isAudioError = Schema.is(JocaAudioError);
/** A request lost on the way must not hold the queue; what it did is read again afterwards. */
const REPLY_TIMEOUT = "60 seconds";

export function createJocaAudioAtoms<R, ER>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, ER>,
  presentationsAtom: Atom.Atom<ReadonlyMap<EnvironmentId, EnvironmentPresentation>>,
) {
  const label = "environment-data:joca:audio";
  const enqueue = createEnvironmentRpcCommand(runtime, {
    label: `${label}-enqueue`,
    tag: WS_METHODS.jocaAudioEnqueue,
  });
  const get = createEnvironmentRpcCommand(runtime, {
    label: `${label}-get`,
    tag: WS_METHODS.jocaAudioGet,
  });
  const read = createEnvironmentRpcCommand(runtime, {
    label: `${label}-read`,
    tag: WS_METHODS.jocaAudioRead,
  });
  const action = createEnvironmentRpcCommand(runtime, {
    label: `${label}-action`,
    tag: WS_METHODS.jocaAudioAction,
  });
  const post = createEnvironmentRpcCommand(runtime, {
    label: `${label}-post`,
    tag: WS_METHODS.jocaAudioPost,
  });
  const jobs = createEnvironmentRpcSubscriptionAtomFamily(runtime, {
    label: `${label}:live`,
    tag: WS_METHODS.jocaAudioSubscribe,
    transform: foldJocaAudioUpdates,
  });
  /** Connected machines with a queue this person may use. */
  const machinesAtom = Atom.make((read) =>
    [...read(presentationsAtom)]
      .filter(
        ([id, { connection, serverConfig }]) =>
          connection.phase === "connected" &&
          serverConfig?.environment.capabilities.jocaAudioQueue === true &&
          read(enqueue.permissionAtom(id)),
      )
      .map(([id]) => id),
  ).pipe(Atom.withLabel("joca-audio-machines"));
  const jobsAtom = Atom.make((read) => {
    const known = new Map<EnvironmentId, ReadonlyArray<JocaAudioChanged> | null>();
    for (const environmentId of read(machinesAtom))
      known.set(
        environmentId,
        selectEnvironmentQueryData(read(jobs({ environmentId, input: { afterRevision: 0 } }))),
      );
    return known;
  }).pipe(Atom.withLabel("joca-audio-jobs"));
  return { enqueue, get, read, action, post, machinesAtom, jobsAtom };
}
/** A chat that moved to another machine takes no more text here, and its composer is closed. */
export const jocaChatAfterMove = (
  chat: ScopedThreadRef,
  shell: Pick<EnvironmentThreadShell, "handoff"> | null,
): ScopedThreadRef =>
  shell?.handoff?.state === "departed"
    ? { environmentId: shell.handoff.environmentId, threadId: shell.handoff.threadId }
    : { environmentId: chat.environmentId, threadId: chat.threadId };

/** Whether a chat of that machine can get its text from a queue. An unknown machine may. */
export const takesJocaAudios = (config: EnvironmentPresentation["serverConfig"]) =>
  !config || config.environment.capabilities.jocaAudioQueue === true;
export type JocaAudioAtoms = ReturnType<typeof createJocaAudioAtoms>;

export interface JocaAudioDevice extends Omit<
  JocaAudioPorts,
  "machine" | "otherMachine" | "canPost" | "post"
> {
  readonly registry: AtomRegistry.AtomRegistry;
  readonly atoms: JocaAudioAtoms;
  readonly presentationsAtom: Atom.Atom<ReadonlyMap<EnvironmentId, EnvironmentPresentation>>;
}

async function reply<A>(run: Promise<AtomCommandResult<A, unknown>>): Promise<JocaAudioReply<A>> {
  const result = await Effect.runPromise(
    Effect.promise(() => run).pipe(
      Effect.timeoutOrElse({ duration: REPLY_TIMEOUT, orElse: () => Effect.succeed(null) }),
    ),
  );
  if (result?._tag === "Success") return { ok: true, value: result.value };
  const error = result && squashAtomCommandFailure(result);
  return { ok: false, reason: isAudioError(error) ? error.reason : "offline" };
}

/** Starts the queue and keeps it in step with the machines. The second value stops it. */
export function startJocaAudioQueue(
  device: JocaAudioDevice,
): readonly [queue: JocaAudioQueue, stop: () => void] {
  const { registry, atoms, presentationsAtom, ...ports } = device;
  const quiet = { reportFailure: false };
  const queue = new JocaAudioQueue({
    ...ports,
    machine: (environmentId): JocaAudioMachine | null =>
      registry.get(atoms.machinesAtom).includes(environmentId)
        ? {
            enqueue: (input) =>
              reply(runAtomCommand(registry, atoms.enqueue, { environmentId, input }, quiet)),
            get: (jobId) =>
              reply(
                runAtomCommand(registry, atoms.get, { environmentId, input: { jobId } }, quiet),
              ),
            read: (input) =>
              reply(runAtomCommand(registry, atoms.read, { environmentId, input }, quiet)),
            action: (input) =>
              reply(runAtomCommand(registry, atoms.action, { environmentId, input }, quiet)),
          }
        : null,
    otherMachine: (than) => {
      const known = registry.get(presentationsAtom);
      const others = registry.get(atoms.machinesAtom).filter((id) => id !== than);
      const isRented = (id: EnvironmentId) =>
        ["server", "cloud"].includes(
          resolveEnvironmentMachineKind(known.get(id)?.serverConfig ?? null),
        );
      return others.find((id) => !isRented(id)) ?? others[0] ?? null;
    },
    canPost: ({ environmentId }) => registry.get(atoms.machinesAtom).includes(environmentId),
    post: ({ environmentId, threadId }, audio) => {
      const { jobId, modelSelection, steer, runtimeMode, interactionMode, saidAt } = audio;
      const input = {
        threadId,
        jobId,
        ...(saidAt === undefined ? {} : { saidAt }),
        text: audio.cleaned ?? audio.original ?? "",
        ...(modelSelection ? { modelSelection } : {}),
        ...(steer ? { steer } : {}),
        ...(runtimeMode ? { runtimeMode } : {}),
        ...(interactionMode ? { interactionMode } : {}),
      };
      return reply(runAtomCommand(registry, atoms.post, { environmentId, input }, quiet));
    },
  });
  let known: ReadonlyMap<EnvironmentId, ReadonlyArray<JocaAudioChanged> | null> = new Map();
  const unsubscribe = registry.subscribe(
    atoms.jobsAtom,
    (next) => {
      const previous = known;
      known = next;
      for (const id of previous.keys()) if (!next.has(id)) queue.machineChanged(id, null);
      for (const [id, jobs] of next)
        if (previous.get(id) !== jobs || !previous.has(id)) queue.machineChanged(id, jobs);
    },
    { immediate: true },
  );
  void queue.check();
  const checks = Effect.runFork(
    Effect.sync(() => void queue.check()).pipe(Effect.delay(JOCA_AUDIO_CHECK_MS), Effect.forever),
  );
  return [
    queue,
    () => {
      Effect.runFork(Fiber.interrupt(checks));
      unsubscribe();
    },
  ];
}
