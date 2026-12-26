import { useAtomValue } from "@effect/atom-react";
import { zoneToTell } from "@t3tools/client-runtime/state/joca-rotinas";
import type { EnvironmentId } from "@t3tools/contracts";
import { useEffect, useEffectEvent, useRef } from "react";

import { useConnectedEnvironmentIds } from "../../state/environments";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";

function FusoNaMaquina({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(environmentId));
  const permitted = useAtomValue(serverEnvironment.updateSettings.permissionAtom(environmentId));
  const update = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: false });
  const ready = settings !== null && permitted;
  const saying = useRef(false);
  const dizer = useEffectEvent(async () => {
    if (!ready || saying.current) return;
    const zone = zoneToTell(settings, Intl.DateTimeFormat().resolvedOptions().timeZone);
    if (zone === null) return;
    saying.current = true;
    await update({ environmentId, input: { patch: { jocaRoutineTimeZone: zone } } });
    saying.current = false;
  });
  // Only what the person does: a computer left on elsewhere would otherwise answer for them each
  // time its connection returns.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- touching the window is an outside event.
  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    const { signal } = controller;
    // Not in the capture phase: that also hears each field the app itself focuses.
    window.addEventListener("focus", dizer, { signal });
    window.addEventListener("pointerdown", dizer, { capture: true, passive: true, signal });
    window.addEventListener("keydown", dizer, { capture: true, passive: true, signal });
    return () => controller.abort();
  }, [ready]);
  return null;
}

/** Tells each machine where the person is, as they touch the app or bring it to the front. */
export function DizerFuso() {
  return useConnectedEnvironmentIds().map((environmentId) => (
    <FusoNaMaquina key={environmentId} environmentId={environmentId} />
  ));
}
