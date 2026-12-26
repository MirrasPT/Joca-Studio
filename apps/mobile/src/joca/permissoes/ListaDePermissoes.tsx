import {
  permissionsWithoutAccounts,
  removePermissionInput,
} from "@t3tools/client-runtime/state/joca-permissoes";
import type { AssistantId, EnvironmentId, JocaPermission } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { formatarQuando } from "../avisos/logica";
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
  const [error, setError] = useState<string | null>(null);

  const remove = async (permission: JocaPermission) => {
    setError(null);
    setRemoving((current) => new Set(current).add(permission.id));
    const result = await setPermission(props.environmentId, removePermissionInput(permission));
    if (result._tag === "Failure") {
      setError(`${gt`Couldn't remove the permission`}: ${result.error}`);
    }
    setRemoving((current) => new Set([...current].filter((id) => id !== permission.id)));
  };

  if (live.data === null) {
    return <Text className="text-sm text-foreground-muted">{live.error ?? gt`Loading…`}</Text>;
  }
  const permissions = permissionsWithoutAccounts(live.data.permissions);
  return (
    <View className="gap-2">
      {error === null ? null : (
        <Text className="text-sm text-danger-foreground" accessibilityRole="alert">
          {error}
        </Text>
      )}
      {permissions.length === 0 ? (
        <Text className="text-sm text-foreground-muted">
          {gt`Nothing yet. It asks you in the chat when it needs something.`}
        </Text>
      ) : null}
      {permissions.map((permission) => {
        const label = permissionLabel(permission.capability, permission.target, messages);
        return (
          <View
            key={permission.id}
            className="flex-row items-center gap-3 rounded-xl border border-border p-3"
          >
            <View className="min-w-0 flex-1 gap-1">
              <Text className="text-sm text-foreground">{label}</Text>
              <Text className="text-xs text-foreground-muted">
                {permissionEffectLabel(permission.effect, messages)}
                {" · "}
                {permission.lastUsedAt === null
                  ? gt`Since ${{ time: formatarQuando(permission.grantedAt) }}`
                  : gt`Last used ${{ time: formatarQuando(permission.lastUsedAt) }}`}
              </Text>
            </View>
            {canSet ? (
              <Button
                label={gt`Take away`}
                accessibilityLabel={`${gt`Take away`}: ${label}`}
                disabled={removing.has(permission.id)}
                onPress={() => void remove(permission)}
              />
            ) : null}
          </View>
        );
      })}
    </View>
  );
}
