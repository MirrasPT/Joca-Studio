import { type EnvironmentId, type JocaPersonEntries, WS_METHODS } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import { AsyncResult, Atom } from "effect/reactivity";

import type { createEnvironmentCatalogAtoms } from "./connections.ts";
import type { EnvironmentRegistry } from "../connection/registry.ts";
import { isUnknownMethod } from "./joca-assistentes-ao-vivo.ts";
import type { PersonPushResult } from "./jocaPessoa.ts";
import type { createServerEnvironmentAtoms } from "./server.ts";
import { type AtomCommandResult, createEnvironmentRpcCommand } from "./runtime.ts";

export const createPersonSettingsPut = <R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) =>
  createEnvironmentRpcCommand(runtime, {
    label: "environment-data:joca:person-settings-put",
    tag: WS_METHODS.jocaPersonSettingsPut,
  });

/** Why a machine did not take the choices decides whether asking again can help. */
export function personPushResult(
  result: AtomCommandResult<Exclude<PersonPushResult, string>, unknown>,
): PersonPushResult {
  if (result._tag === "Success") return result.value;
  if (isUnknownMethod(result.cause)) return "outdated";
  return result.cause.reasons.some(
    (reason) =>
      Cause.isFailReason(reason) &&
      Predicate.isTagged(reason.error, "EnvironmentAuthorizationError"),
  )
    ? "denied"
    : "failed";
}

/** The person's choices on every machine that is connected now. */
export const createPersonMachinesAtom = (
  catalog: Pick<ReturnType<typeof createEnvironmentCatalogAtoms>, "catalogValueAtom" | "stateAtom">,
  server: Pick<ReturnType<typeof createServerEnvironmentAtoms>, "settingsValueAtom">,
) =>
  Atom.make((get): ReadonlyMap<EnvironmentId, JocaPersonEntries> => {
    const machines = new Map<EnvironmentId, JocaPersonEntries>();
    for (const environmentId of get(catalog.catalogValueAtom).entries.keys()) {
      const connected = Option.exists(
        AsyncResult.value(get(catalog.stateAtom(environmentId))),
        ({ phase }) => phase === "connected",
      );
      const settings = get(server.settingsValueAtom(environmentId));
      if (connected && settings !== null) machines.set(environmentId, settings.jocaPerson);
    }
    return machines;
  }).pipe(Atom.withLabel("joca:person-machines"));
