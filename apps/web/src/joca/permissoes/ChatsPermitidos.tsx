import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { useState } from "react";

import { SettingsRow } from "../../components/settings/settingsLayout";
import { useOptionalSettingsScope } from "../../components/settings/SettingsScopeContext";
import { Button } from "../../components/ui/button";
import { localEnvironmentIdAtom } from "../../state/primaryEnvironment";
import { avisarSeFalhou } from "../assistente/avisos/rpc";
import { removeChatPermission, useCanSet, usePermissions } from "./rpc";

/** What the owner allowed for good in each chat, on the machine the page shows. */
export function JocaChatPermissionsRow() {
  const scope = useOptionalSettingsScope();
  const local = useAtomValue(localEnvironmentIdAtom);
  const environmentId =
    scope?.environment?.connection.phase === "connected" ? scope.environment.environmentId : local;
  return environmentId === null ? null : (
    <ChatPermissions key={environmentId} environmentId={environmentId} />
  );
}

function ChatPermissions({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const chats = usePermissions(environmentId).data?.chats;
  const canSet = useCanSet(environmentId);
  const [removing, setRemoving] = useState<ReadonlySet<string>>(new Set());
  // A machine from before this keeps no such list.
  if (chats === undefined) return null;

  const remove = async (id: string) => {
    setRemoving((current) => new Set(current).add(id));
    avisarSeFalhou(
      gt`Couldn't remove the permission`,
      await removeChatPermission(environmentId, { id }),
    );
    setRemoving((current) => new Set([...current].filter((other) => other !== id)));
  };

  return (
    <SettingsRow
      id="joca-chat-permissions"
      title={gt`Always allowed in a chat`}
      description={
        chats.length === 0 ? (
          <T>Nothing yet. When a chat asks, you can choose to always allow it there.</T>
        ) : (
          <T>
            Each of these goes ahead without asking, only in that chat. Payments always ask, and so
            do publishing and deleting unless the chat is in YOLO mode.
          </T>
        )
      }
    >
      {chats.length === 0 ? null : (
        <ul className="grid gap-2 pt-3">
          {chats.map(({ id, chat, phrase }) => (
            <li key={id} className="flex items-center gap-3 text-sm">
              <div className="min-w-0 flex-1" data-joca-sem-traducao>
                <p className="wrap-anywhere">{phrase}</p>
                <p className="text-muted-foreground text-xs wrap-anywhere">{chat}</p>
              </div>
              <Button
                size="sm"
                variant="outline"
                disabled={!canSet || removing.has(id)}
                aria-label={gt`Take away: ${{ phrase }}`}
                onClick={() => void remove(id)}
              >
                {gt`Take away`}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </SettingsRow>
  );
}
