// Joca Studio — passar um assistente para outro computador e o que os ecrãs de restauro dizem, na web e no
// telemóvel. Os textos resolvem-se no ecrã (`useMessages`) e traduzem-se em `../joca/textos/cofre.ts`.
import {
  JocaAssistantLeftOut,
  type JocaAssistantMoveResult,
  type JocaBackupPreview,
  WS_METHODS,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import type { Atom } from "effect/reactivity";
import * as Schema from "effect/Schema";
import { msg } from "gt-i18n";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import type { JocaVaultOutcome } from "./jocaCofre.ts";
import { createEnvironmentRpcCommand } from "./runtime.ts";

export function createJocaTransferCommands<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  return {
    leave: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:joca:assistant-leave",
      tag: WS_METHODS.jocaAssistantLeave,
    }),
    receive: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:joca:assistant-receive",
      tag: WS_METHODS.jocaAssistantReceive,
    }),
    moveRead: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:joca:assistant-move-read",
      tag: WS_METHODS.jocaAssistantMoveRead,
    }),
    routinesStart: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:joca:assistant-routines-start",
      tag: WS_METHODS.jocaAssistantRoutinesStart,
    }),
    routinesStop: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:joca:assistant-routines-stop",
      tag: WS_METHODS.jocaAssistantRoutinesStop,
    }),
    inBackup: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:joca:assistants-in-backup",
      tag: WS_METHODS.jocaAssistantsInBackup,
    }),
    fromBackup: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:joca:assistant-from-backup",
      tag: WS_METHODS.jocaAssistantFromBackup,
    }),
  };
}

export type JocaMoveOutcome =
  /**
   * `stoppedThere`: it arrived but was not turned on, so it takes no messages there either.
   * `routinesOff`: it works there, and some of its routines still have to be turned on.
   */
  | {
      readonly _tag: "Moved";
      readonly routinesOff: boolean;
      readonly stoppedThere: boolean;
      /** What of its conversation couldn't be read and stayed behind. */
      readonly leftOut?: JocaAssistantLeftOut;
      /** The answer of arriving was lost: whether all of the chat got there is not known. */
      readonly chatUnconfirmed?: true;
    }
  /**
   * `stillStopped`: it takes no messages and runs nothing here. `mayBeThere`: the other computer may have
   * it, so they were left stopped on purpose.
   */
  | {
      readonly _tag: "Failed";
      readonly error: string;
      readonly stillStopped: boolean;
      readonly mayBeThere: boolean;
      /** What was not sent because it couldn't be read, when it may have arrived. */
      readonly leftOut?: JocaAssistantLeftOut;
      /** It got there, but the answer of arriving was lost. */
      readonly chatUnconfirmed?: true;
    };

const decodePackage = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ deFora: Schema.optionalKey(JocaAssistantLeftOut) })),
);
/** The package says itself what stayed behind, for when the other computer does not. */
const leftOutOfPackage = (pacote: string) => Option.getOrUndefined(decodePackage(pacote))?.deFora;

/** Present and not merely left behind, whether or not it was turned on. */
const hasIt = (state: JocaAssistantMoveResult) =>
  state.here === "present" && state.move?.kind !== "left";
const isWithout = (state: JocaAssistantMoveResult) =>
  state.here === "absent" || (state.here === "present" && state.move?.kind === "left");
/** It does nothing there: an earlier try brought it in and nobody turned it on. */
const isIdle = (state: JocaAssistantMoveResult) =>
  isWithout(state) || (state.here === "present" && state.move?.closed === true);

/**
 * Between two connected machines. The one it leaves stops first, so two never do the same work and
 * nothing it writes is left out; only when the other one has it does that one start.
 * If it fails half way, it goes back on here only when the other one says it does nothing
 * with the assistant; in doubt, both stay stopped and the person is told.
 */
export async function moveAssistant(steps: {
  /** What the other computer has of it. */
  readonly there: () => Promise<JocaVaultOutcome<JocaAssistantMoveResult>>;
  /** And the one it leaves. */
  readonly here: () => Promise<JocaVaultOutcome<JocaAssistantMoveResult>>;
  readonly leave: () => Promise<JocaVaultOutcome<{ readonly package: string }>>;
  readonly receive: (
    pacote: string,
  ) => Promise<JocaVaultOutcome<{ readonly leftOut?: JocaAssistantLeftOut }>>;
  /** It arrived: the one left here takes no more messages until it is turned on again. */
  readonly closeHere: () => Promise<JocaVaultOutcome<unknown>>;
  readonly startThere: () => Promise<JocaVaultOutcome<{ readonly failed: number }>>;
  readonly startHere: () => Promise<JocaVaultOutcome<unknown>>;
}): Promise<JocaMoveOutcome> {
  const before = await steps.there();
  const left = await steps.leave();
  if (left._tag === "Failure") {
    // The answer may be all that was lost: read whether they stopped.
    const origin = await steps.here();
    return {
      _tag: "Failed",
      error: left.error,
      stillStopped: origin._tag === "Failure" || origin.value.move?.kind === "left",
      mayBeThere: false,
    };
  }
  const arrived = await steps.receive(left.value.package);
  const leftOut =
    (arrived._tag === "Success" ? arrived.value.leftOut : undefined) ??
    leftOutOfPackage(left.value.package);
  const chat = leftOut === undefined ? {} : { leftOut };
  const unconfirmed = arrived._tag === "Failure" ? { chatUnconfirmed: true as const } : {};
  if (arrived._tag === "Failure") {
    const after = await steps.there();
    // Only the answer was lost: it was not there before, and is now.
    const landed =
      after._tag === "Success" &&
      hasIt(after.value) &&
      before._tag === "Success" &&
      isWithout(before.value);
    if (!landed && after._tag === "Success" && isIdle(after.value)) {
      const back = await steps.startHere();
      return {
        _tag: "Failed",
        error: arrived.error,
        stillStopped: back._tag === "Failure",
        mayBeThere: false,
      };
    }
    if (!landed) {
      return {
        _tag: "Failed",
        error: arrived.error,
        stillStopped: true,
        mayBeThere: true,
        ...chat,
      };
    }
  }
  const closed = await steps.closeHere();
  if (closed._tag === "Failure") {
    return {
      _tag: "Failed",
      error: closed.error,
      stillStopped: true,
      mayBeThere: true,
      ...chat,
      ...unconfirmed,
    };
  }
  const started = await steps.startThere();
  return {
    ...chat,
    ...unconfirmed,
    _tag: "Moved",
    routinesOff: started._tag === "Success" && started.value.failed > 0,
    stoppedThere: started._tag === "Failure",
  };
}

/**
 * «Turn on here», on a machine where a move left the routines stopped. With the other one in reach
 * they are stopped there first, and nothing starts if that fails; out of reach, the person decides.
 */
export async function turnOnHere(steps: {
  /** Null when the other machine is off, or the move did not keep which one it was. */
  readonly stopThere: (() => Promise<JocaVaultOutcome<unknown>>) | null;
  readonly confirmAlone: () => Promise<boolean>;
  readonly startHere: () => Promise<JocaVaultOutcome<unknown>>;
}): Promise<
  | { readonly _tag: "Started" }
  | { readonly _tag: "Cancelled" }
  | { readonly _tag: "Failed"; readonly error: string; readonly at: "there" | "here" }
> {
  if (steps.stopThere === null) {
    if (!(await steps.confirmAlone())) return { _tag: "Cancelled" };
  } else {
    const stopped = await steps.stopThere();
    if (stopped._tag === "Failure") return { _tag: "Failed", error: stopped.error, at: "there" };
  }
  const started = await steps.startHere();
  return started._tag === "Failure"
    ? { _tag: "Failed", error: started.error, at: "here" }
    : { _tag: "Started" };
}

export const JOCA_BACKUP_LEFT_OUT: Readonly<Record<JocaBackupPreview["leftOut"][number], string>> =
  {
    projectFiles: msg("Project files and the folders of chats with no project"),
    screenRecordings: msg("The original videos of screen recordings"),
    linkedAccounts: msg("Connected accounts, keys, servers and devices: connect them again"),
    appSettings: msg("Settings, shortcuts and themes"),
    deletedAssistants: msg("Deleted assistants and skills waiting for approval"),
    activityHistory: msg("Activity and usage history"),
    agentSessions: msg("The agents’ own sessions: the chat history does come"),
    vaultElsewhere: msg("The vault, which is kept on another machine"),
  };

/** The part of the list that holds for every backup, to show before one is restored. */
export const JOCA_BACKUP_NEVER: ReadonlyArray<JocaBackupPreview["leftOut"][number]> = [
  "projectFiles",
  "screenRecordings",
  "linkedAccounts",
  "appSettings",
  "deletedAssistants",
  "activityHistory",
  "agentSessions",
];
