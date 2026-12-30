import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useState } from "react";

import { Alert, AlertAction, AlertDescription, AlertTitle } from "../../components/ui/alert";
import { Button } from "../../components/ui/button";
import { localEnvironmentIdAtom } from "../../state/primaryEnvironment";
import { avisarSeFalhou } from "../assistente/avisos/rpc";
import { suspendAssistants, useAssistants, useCanSuspend } from "./rpc";

function useSuspend(environmentId: EnvironmentId) {
  const gt = useGT();
  const [busy, setBusy] = useState(false);
  const suspend = async (suspended: boolean) => {
    setBusy(true);
    const result = await suspendAssistants(environmentId, suspended);
    setBusy(false);
    avisarSeFalhou(
      suspended ? gt`Couldn't stop the assistants` : gt`Couldn't resume the assistants`,
      result,
    );
  };
  return { busy, suspend };
}

/** Says that everything is stopped, wherever assistants show, and lets it go on. */
export function JocaSuspendedBanner(props: {
  readonly environmentId: EnvironmentId;
  /** Where there are several, which one is stopped. */
  readonly machine?: string | null;
}) {
  const gt = useGT();
  const data = useAssistants(props.environmentId).data;
  const canSuspend = useCanSuspend(props.environmentId);
  const { busy, suspend } = useSuspend(props.environmentId);
  if ((data?.suspendedAt ?? null) === null) return null;
  const { machine = null } = props;
  const restored = data?.suspendedByRestore === true;
  return (
    <Alert variant="warning">
      <AlertTitle>
        {machine === null ? gt`Everything is stopped` : gt`Everything is stopped on ${{ machine }}`}
      </AlertTitle>
      <AlertDescription>
        {restored
          ? gt`This came from a backup. Routines, alarms and waiting messages are stopped, because the old computer may be doing the same work. Resume once it is off.`
          : gt`Assistants, bots and routines do nothing until you resume. Nothing restarts by itself.`}
      </AlertDescription>
      {canSuspend ? (
        <AlertAction>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void suspend(false)}>
            {gt`Resume`}
          </Button>
        </AlertAction>
      ) : null}
    </Alert>
  );
}

/** For the chats list: shown only after a restore, when there may be no assistant to say it. */
export function JocaRestoreHoldBanner() {
  const environmentId = useAtomValue(localEnvironmentIdAtom);
  return environmentId === null ? null : <RestoreHold environmentId={environmentId} />;
}

function RestoreHold(props: { readonly environmentId: EnvironmentId }) {
  const restored = useAssistants(props.environmentId).data?.suspendedByRestore === true;
  return restored ? (
    <div className="px-2 pb-2">
      <JocaSuspendedBanner environmentId={props.environmentId} />
    </div>
  ) : null;
}

/** The one button that stops every assistant, bot and routine of that machine; then the banner. */
export function JocaStopEverything(props: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const assistants = useAssistants(props.environmentId).data;
  const canSuspend = useCanSuspend(props.environmentId);
  const { busy, suspend } = useSuspend(props.environmentId);
  if (assistants === null) return null;
  if (assistants.suspendedAt !== null) {
    return <JocaSuspendedBanner environmentId={props.environmentId} />;
  }
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button
        size="sm"
        variant="destructive-outline"
        disabled={busy || !canSuspend}
        onClick={() => void suspend(true)}
      >
        {gt`Stop everything`}
      </Button>
      <p className="min-w-0 flex-1 text-muted-foreground text-xs">
        {gt`Stops your assistants, their bots and all routines. Your own chats keep going.`}
      </p>
    </div>
  );
}
