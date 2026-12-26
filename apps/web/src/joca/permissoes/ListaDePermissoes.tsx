import {
  permissionsWithoutAccounts,
  removePermissionInput,
} from "@t3tools/client-runtime/state/joca-permissoes";
import type { AssistantId, EnvironmentId, JocaPermission } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { Skeleton } from "../../components/ui/skeleton";
import { formatarQuando } from "../assistente/avisos/logica";
import { avisarSeFalhou } from "../assistente/avisos/rpc";
import { permissionEffectLabel, permissionLabel } from "./rotulos";
import { setPermission, useCanSet, usePermissions } from "./rpc";

/** What one assistant may do without asking, each with a way to take it off at once. */
export function JocaPermissionList(props: {
  readonly environmentId: EnvironmentId;
  readonly assistantId: AssistantId;
}) {
  const gt = useGT();
  const messages = useMessages();
  const live = usePermissions(props.environmentId, props.assistantId);
  const canSet = useCanSet(props.environmentId);
  const [removing, setRemoving] = useState<ReadonlySet<string>>(new Set());

  const remove = async (permission: JocaPermission) => {
    setRemoving((current) => new Set(current).add(permission.id));
    const result = await setPermission(props.environmentId, removePermissionInput(permission));
    avisarSeFalhou(gt`Couldn't remove the permission`, result);
    setRemoving((current) => new Set([...current].filter((id) => id !== permission.id)));
  };

  if (live.data === null) {
    return live.error === null ? (
      <Skeleton className="h-10 w-full" />
    ) : (
      <div className="flex flex-col items-start gap-2 text-sm" role="alert">
        <p className="whitespace-pre-wrap text-muted-foreground">{live.error}</p>
        <Button variant="outline" size="sm" onClick={live.refresh}>
          {gt`Try again`}
        </Button>
      </div>
    );
  }
  const permissions = permissionsWithoutAccounts(live.data.permissions);
  if (permissions.length === 0) {
    return (
      <p className="text-muted-foreground text-sm">
        {gt`Nothing yet. It asks you in the chat when it needs something.`}
      </p>
    );
  }
  return (
    <ul className="flex flex-col divide-y divide-border rounded-md border border-border text-sm">
      {permissions.map((permission) => {
        const label = permissionLabel(permission.capability, permission.target, messages);
        return (
          <li key={permission.id} className="flex items-center gap-3 px-3 py-2" aria-label={label}>
            <div className="flex min-w-0 flex-1 flex-col">
              <p className="wrap-anywhere">{label}</p>
              <p className="text-muted-foreground text-xs">
                {permissionEffectLabel(permission.effect, messages)}
                {" · "}
                {permission.lastUsedAt === null
                  ? gt`Since ${{ time: formatarQuando(permission.grantedAt) }}`
                  : gt`Last used ${{ time: formatarQuando(permission.lastUsedAt) }}`}
              </p>
            </div>
            {canSet ? (
              <Button
                variant="outline"
                size="xs"
                disabled={removing.has(permission.id)}
                onClick={() => void remove(permission)}
              >
                {gt`Take away`}
              </Button>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
