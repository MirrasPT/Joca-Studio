import { accountAllowed, accountInput } from "@t3tools/client-runtime/state/joca-permissoes";
import type { AssistantId, EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";

import { AppText as Text } from "../../components/ui/AppText";
import { ListSection } from "../../components/ui/ListSection";
import { ListToggleRow } from "../../components/ui/ListToggleRow";
import { useServerConfigs } from "../../state/entities";
import { setPermission, useCanSet, usePermissions } from "./rpc";

/** The accounts connected on that machine, and which of them this assistant may use. */
export function JocaAssistantAccounts(props: {
  readonly environmentId: EnvironmentId;
  readonly assistantId: AssistantId;
}) {
  const gt = useGT();
  const { environmentId, assistantId } = props;
  const accounts = useServerConfigs().get(environmentId)?.settings.jocaApiKeys ?? [];
  const permissions = usePermissions(environmentId, assistantId).data?.permissions ?? null;
  const canSet = useCanSet(environmentId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (accounts.length === 0) {
    return <Text className="text-sm text-foreground-muted">{gt`No accounts connected yet.`}</Text>;
  }
  const change = async (accountId: string, allowed: boolean) => {
    if (permissions === null) return;
    setBusy(true);
    setError(null);
    const result = await setPermission(
      environmentId,
      accountInput(assistantId, accountId, allowed, permissions),
    );
    setBusy(false);
    if (result._tag === "Failure") {
      setError(`${gt`Couldn't change the account`}: ${result.error}`);
    }
  };
  return (
    <ListSection
      separated
      problem={error ?? undefined}
      footer={gt`Turning an account off stops what the assistant is doing now.`}
    >
      {accounts.map(({ id, label }) => (
        <ListToggleRow
          key={id}
          label={label}
          value={permissions !== null && accountAllowed(permissions, id)}
          disabled={busy || !canSet || permissions === null}
          onValueChange={(allowed) => void change(id, allowed)}
        />
      ))}
    </ListSection>
  );
}
