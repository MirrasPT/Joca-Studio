// JOCA: máquinas — in the desktop app each connected machine's loopback is also reachable as
// `<host>.localhost`, so two machines' `localhost:3000` can be open side by side.
import { useAtomValue } from "@effect/atom-react";
import type {
  DesktopPreviewBridge,
  DesktopPreviewTunnelMachine,
  EnvironmentId,
} from "@t3tools/contracts";
import { isLoopbackHost } from "@t3tools/shared/preview";
import { Atom } from "effect/reactivity";

import { tunnelsEnvironmentLoopback } from "~/browser/browserTargetResolver";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { environmentPresentations, environmentSummaries } from "~/state/presentation";

const tunnelMachinesAtom = Atom.make((get): ReadonlyArray<DesktopPreviewTunnelMachine> =>
  get(environmentSummaries.connectedEnvironmentIdsAtom).flatMap((environmentId) => {
    const target = get(environmentPresentations.presentationAtom(environmentId))?.entry.target;
    return target
      ? [{ environmentId, label: target.label, local: !tunnelsEnvironmentLoopback(target) }]
      : [];
  }),
).pipe(Atom.withLabel("desktop:preview-tunnel-machines"));

const machineHostsAtom = Atom.make<ReadonlyMap<EnvironmentId, string>>(new Map()).pipe(
  Atom.keepAlive,
  Atom.withLabel("desktop:preview-machine-hosts"),
);

/** Keeps desktop main's machine names in step with the connected environments. */
export function startTunnelMachinesSync(preview: DesktopPreviewBridge): () => void {
  let sent = "";
  let latest = 0;
  const sync = () => {
    const machines = appAtomRegistry.get(tunnelMachinesAtom);
    const key = JSON.stringify(machines);
    if (key === sent) return;
    sent = key;
    const call = ++latest;
    preview.setTunnelMachines(machines).then(
      (hosts) => {
        if (call !== latest) return;
        appAtomRegistry.set(
          machineHostsAtom,
          new Map(machines.map(({ environmentId }, index) => [environmentId, hosts[index]!])),
        );
      },
      (error: unknown) => {
        // Retried on the next change; meanwhile plain localhost keeps working.
        if (call === latest) sent = "";
        console.warn("[preview] could not name machines for the preview tunnel", error);
      },
    );
  };
  const unsubscribe = appAtomRegistry.subscribe(tunnelMachinesAtom, sync);
  sync();
  return unsubscribe;
}

/** The environment's `<host>.localhost` name, only while more than one machine is named. */
export function useMachineHost(environmentId: EnvironmentId): string | null {
  const hosts = useAtomValue(machineHostsAtom);
  return hosts.size > 1 ? (hosts.get(environmentId) ?? null) : null;
}

/** A loopback URL on the named machine; other URLs are left alone. */
export function machineUrl(url: string, host: string | null): string {
  if (host === null) return url;
  const parsed = new URL(url);
  if (!isLoopbackHost(parsed.hostname)) return url;
  parsed.hostname = `${host}.localhost`;
  return parsed.toString();
}
