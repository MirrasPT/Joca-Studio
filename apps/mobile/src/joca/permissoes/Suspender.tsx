import type { EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { suspendAssistants, useAssistants, useCanSuspend } from "./rpc";

function useSuspend(environmentId: EnvironmentId) {
  const gt = useGT();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const suspend = async (suspended: boolean) => {
    setBusy(true);
    setError(null);
    const result = await suspendAssistants(environmentId, suspended);
    setBusy(false);
    if (result._tag === "Failure") {
      const title = suspended
        ? gt`Couldn't stop the assistants`
        : gt`Couldn't resume the assistants`;
      setError(`${title}: ${result.error}`);
    }
  };
  const problem =
    error === null ? null : (
      <Text className="text-sm text-danger-foreground" accessibilityRole="alert">
        {error}
      </Text>
    );
  return { busy, suspend, problem };
}

/** Says that everything is stopped, wherever assistants show, and lets it go on. */
export function JocaSuspendedBanner(props: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const data = useAssistants(props.environmentId).data;
  const canSuspend = useCanSuspend(props.environmentId);
  const { busy, suspend, problem } = useSuspend(props.environmentId);
  if ((data?.suspendedAt ?? null) === null) return null;
  return (
    <View className="gap-2 rounded-xl border border-border bg-card p-3">
      <Text className="text-sm font-t3-medium text-foreground">{gt`Everything is stopped`}</Text>
      <Text className="text-sm text-foreground-muted">
        {data?.suspendedByRestore === true
          ? gt`This came from a backup. Routines, alarms and waiting messages are stopped, because the old computer may be doing the same work. Resume once it is off.`
          : gt`Assistants, bots and routines do nothing until you resume. Nothing restarts by itself.`}
      </Text>
      {problem}
      {canSuspend ? (
        <Button label={gt`Resume`} loading={busy} onPress={() => void suspend(false)} />
      ) : null}
    </View>
  );
}

/** For the home list: shown only after a restore, when there may be no assistant to say it. */
export function JocaRestoreHoldBanner(props: { readonly environmentId: EnvironmentId }) {
  const restored = useAssistants(props.environmentId).data?.suspendedByRestore === true;
  return restored ? (
    <View className="px-3 py-1">
      <JocaSuspendedBanner environmentId={props.environmentId} />
    </View>
  ) : null;
}

/** The one button that stops every assistant, bot and routine of that machine; then the banner. */
export function JocaStopEverything(props: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const assistants = useAssistants(props.environmentId).data;
  const canSuspend = useCanSuspend(props.environmentId);
  const { busy, suspend, problem } = useSuspend(props.environmentId);
  if (assistants === null) return null;
  if (assistants.suspendedAt !== null) {
    return <JocaSuspendedBanner environmentId={props.environmentId} />;
  }
  return (
    <View className="gap-2">
      <Button
        label={gt`Stop everything`}
        tone="danger"
        loading={busy}
        disabled={!canSuspend}
        onPress={() => void suspend(true)}
      />
      {problem}
      <Text className="text-xs text-foreground-muted">
        {gt`Stops every assistant, bot and routine at once.`}
      </Text>
    </View>
  );
}
