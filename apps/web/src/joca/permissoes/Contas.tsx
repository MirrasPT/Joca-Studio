import { accountAllowed, accountInput } from "@t3tools/client-runtime/state/joca-permissoes";
import type { AssistantId, EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useState } from "react";

import { Switch } from "../../components/ui/switch";
import { useServerConfigs } from "../../state/entities";
import { avisarSeFalhou } from "../assistente/avisos/rpc";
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

  if (accounts.length === 0) {
    return <p className="text-muted-foreground text-sm">{gt`No accounts connected yet.`}</p>;
  }
  const change = async (accountId: string, allowed: boolean) => {
    if (permissions === null) return;
    setBusy(true);
    const result = await setPermission(
      environmentId,
      accountInput(assistantId, accountId, allowed, permissions),
    );
    setBusy(false);
    avisarSeFalhou(gt`Couldn't change the account`, result);
  };
  return (
    <div className="flex flex-col gap-2">
      <ul className="flex flex-col divide-y divide-border rounded-md border border-border text-sm">
        {accounts.map(({ id, label }) => (
          <li key={id} className="flex items-center gap-3 px-3 py-2">
            <span className="min-w-0 flex-1 wrap-anywhere">{label}</span>
            <Switch
              aria-label={label}
              checked={permissions !== null && accountAllowed(permissions, id)}
              disabled={busy || !canSet || permissions === null}
              onCheckedChange={(allowed) => void change(id, allowed)}
            />
          </li>
        ))}
      </ul>
      <p className="text-muted-foreground text-xs">
        {gt`Turning an account off stops what the assistant is doing now.`}
      </p>
    </div>
  );
}
