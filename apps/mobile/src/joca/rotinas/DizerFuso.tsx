import { useAtomValue } from "@effect/atom-react";
import { zoneToTell } from "@t3tools/client-runtime/state/joca-rotinas";
import type { EnvironmentId } from "@t3tools/contracts";
import { useEffect, useEffectEvent, useRef } from "react";
import { AppState } from "react-native";

import { connectedEnvironmentIdsAtom } from "../../state/presentation";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";

const aoTocar = new Set<() => void>();

/** The person touched the app, wherever it was. */
export const tocouNaApp = () => aoTocar.forEach((dizer) => dizer());

function FusoNaMaquina({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(environmentId));
  const permitted = useAtomValue(serverEnvironment.updateSettings.permissionAtom(environmentId));
  const update = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: false });
  const ready = settings !== null && permitted;
  const saying = useRef(false);
  const dizer = useEffectEvent(async () => {
    if (!ready || saying.current || AppState.currentState !== "active") return;
    const zone = zoneToTell(settings, Intl.DateTimeFormat().resolvedOptions().timeZone);
    if (zone === null) return;
    saying.current = true;
    await update({ environmentId, input: { patch: { jocaRoutineTimeZone: zone } } });
    saying.current = false;
  });
  // Only what the person does: a device left on elsewhere would otherwise answer for them each
  // time its connection returns.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- touching the app is an outside event.
  useEffect(() => {
    if (!ready) return;
    const tocar = () => void dizer();
    aoTocar.add(tocar);
    const subscription = AppState.addEventListener("change", tocar);
    return () => {
      aoTocar.delete(tocar);
      subscription.remove();
    };
  }, [ready]);
  return null;
}

/** Tells each machine where the person is, as they touch the app or bring it to the front. */
export function DizerFuso() {
  return useAtomValue(connectedEnvironmentIdsAtom).map((environmentId) => (
    <FusoNaMaquina key={environmentId} environmentId={environmentId} />
  ));
}
