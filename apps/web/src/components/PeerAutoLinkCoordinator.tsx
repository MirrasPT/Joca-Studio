// JOCA: PEER-AUTO
import { useAtomValue } from "@effect/atom-react";
import {
  acceptsAutoLink,
  AUTO_LINK_ACCESS,
  AUTO_LINK_TIMEOUT_MS,
  type AutoLinkAttempt,
  autoLinkAttempt,
  autoLinkFailureIsNew,
  linkBatchCandidates,
  linkBatchFailureLabel,
  linkListState,
  nextAutoLink,
  runLinkBatch,
} from "@t3tools/client-runtime/link-batch";
import { linkableMachines } from "@t3tools/client-runtime/link-request";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { AuthAccessWriteScope, type EnvironmentId } from "@t3tools/contracts";
import * as Result from "effect/Result";
import { useGT, useMessages } from "gt-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { useEnvironments } from "~/state/environments";
import { mintPairingCodeOn } from "~/state/peerPairingCode";
import { peerLinkEnvironment } from "~/state/peerLinks";
import { useEnvironmentQuery } from "~/state/query";
import { useEnvironmentsWithScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import { toastManager } from "./ui/toast";
import { textoDoEcra } from "~/joca/i18n/texto";

const NO_DECLINED: ReadonlyArray<string> = [];

/**
 * Links every pair of the user's machines this client is connected to, both ways, as
 * Link several would: each code minted on its machine with this client's session there.
 */
export function PeerAutoLinkCoordinator() {
  const { environments } = useEnvironments();
  const hosts = environments.filter(
    (environment) =>
      environment.connection.phase === "connected" && acceptsAutoLink(environment.serverConfig),
  );
  if (hosts.length < 2) return null;
  const accepting = new Set(hosts.map((environment) => environment.environmentId));
  return hosts.map((environment) => (
    <AutoLinkFrom
      key={environment.environmentId}
      environmentId={environment.environmentId}
      label={environment.label}
      declined={environment.serverConfig?.settings.peerAutoLinkDeclined ?? NO_DECLINED}
      accepting={accepting}
    />
  ));
}

function AutoLinkFrom({
  environmentId,
  label,
  declined,
  accepting,
}: {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly declined: ReadonlyArray<string>;
  readonly accepting: ReadonlySet<EnvironmentId>;
}) {
  const gt = useGT();
  const m = useMessages();
  const { environments } = useEnvironments();
  const canLink = useAtomValue(peerLinkEnvironment.link.permissionAtom(environmentId));
  const targets = environments.filter(
    (environment) =>
      environment.environmentId !== environmentId &&
      accepting.has(environment.environmentId) &&
      !declined.includes(environment.environmentId),
  );
  const writable = useEnvironmentsWithScope(targets, AuthAccessWriteScope);
  // Listing probes every linked machine, so it is read only while there is one to link.
  const wanted = canLink && targets.some((target) => writable.has(target.environmentId));
  const links = useEnvironmentQuery(
    wanted ? peerLinkEnvironment.list({ environmentId, input: {} }) : null,
  );
  const listState = linkListState(links);
  const listError = wanted && listState === "failed" ? (textoDoEcra(links.error) ?? "") : null;
  const candidates = linkBatchCandidates(
    linkableMachines({
      environments,
      threadEnvironmentId: environmentId,
      links: links.data?.links ?? [],
    }),
    writable,
    listState,
  );
  const link = useAtomCommand(peerLinkEnvironment.linkInBatch, {
    label: "link environments automatically",
    // The failure cause holds the request, and with it the code; keep it out of the console.
    reportFailure: false,
    reportDefect: false,
  });
  const attempts = useRef<ReadonlyMap<EnvironmentId, AutoLinkAttempt>>(new Map());
  const running = useRef(false);
  const planned = useRef<string | null>(null);
  const reportedListError = useRef<string | null>(null);
  // A batch that ends re-plans, so machines that became ready while it ran are not left waiting.
  const [settled, setSettled] = useState(0);

  const plan = useEffectEvent((situation: string) => {
    if (running.current || !wanted || situation === planned.current) return;
    planned.current = situation;
    // Without the list no machine can be picked; say so once per distinct failure.
    if (listError !== null && listError !== reportedListError.current) {
      toastManager.add({
        type: "error",
        title: gt`Could not check which machines ${{ from: label }} is linked to`,
        description: `${listError} ${gt`Nothing is linked automatically until it can.`}`,
      });
    }
    reportedListError.current = listError;
    const next = nextAutoLink({
      candidates,
      declined,
      accepting,
      attempts: attempts.current,
      now: Date.now(),
    });
    attempts.current = next.attempts;
    if (next.machines.length === 0) return;
    running.current = true;
    void runLinkBatch({
      machines: next.machines,
      access: AUTO_LINK_ACCESS,
      automatic: true,
      timeoutMs: AUTO_LINK_TIMEOUT_MS,
      mint: mintPairingCodeOn,
      link: async (input) => {
        const result = await link({ environmentId, input });
        return result._tag === "Success"
          ? Result.succeed(result.value)
          : Result.fail(squashAtomCommandFailure(result));
      },
      refreshLinks: links.refresh,
      onOutcome: (targetId, outcome) => {
        const target = next.machines.find((machine) => machine.environmentId === targetId);
        if (target === undefined) return;
        const previous = attempts.current.get(targetId);
        const attempt = autoLinkAttempt(target, outcome, previous, Date.now());
        attempts.current = new Map(attempts.current).set(targetId, attempt);
        // The same failure on every reconnect is reported once.
        if (outcome.kind === "linked" || !autoLinkFailureIsNew(previous, attempt)) return;
        toastManager.add({
          type: "error",
          title: gt`Could not link ${{ from: label }} to ${{ to: target.label }} automatically`,
          description: `${textoDoEcra(outcome.detail) ?? linkBatchFailureLabel(outcome.failure, m)} ${gt`It is tried again when its address or connection changes, or link it in Settings → Environments.`}`,
        });
      },
    }).finally(() => {
      running.current = false;
      setSettled((count) => count + 1);
    });
  });
  const situation = JSON.stringify([
    wanted,
    listError,
    candidates.map(({ machine, blocked }) => [machine.environmentId, blocked, machine.urls]),
    declined,
    [...accepting],
    settled,
  ]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- linking is a side effect on the user's machines, run when the connections, links or addresses this client sees change
  useEffect(() => {
    plan(situation);
  }, [situation]);
  return null;
}
