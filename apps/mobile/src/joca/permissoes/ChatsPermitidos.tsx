import type { EnvironmentId, JocaChatPermission } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";

import * as Dialog from "../../components/ui/Dialog";
import { ListRow } from "../../components/ui/ListRow";
import { ListSection } from "../../components/ui/ListSection";
import { removeChatPermission, useCanSet, usePermissions } from "./rpc";

/** What the owner allowed for good in each chat, on this machine. */
export function ChatPermissionsSection(props: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const { environmentId } = props;
  const chats = usePermissions(environmentId).data?.chats;
  const canSet = useCanSet(environmentId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A machine from before this keeps no such list.
  if (chats === undefined || chats.length === 0) return null;

  const remove = async ({ id }: JocaChatPermission) => {
    setBusy(true);
    setError(null);
    const result = await removeChatPermission(environmentId, { id });
    setBusy(false);
    if (result._tag === "Failure") setError(result.error);
  };

  return (
    <ListSection
      title={gt`Always allowed in a chat`}
      separated
      problem={error ?? undefined}
      footer={gt`Each of these goes ahead without asking, only in that chat. Payments always ask, and so do publishing and deleting unless the chat is in YOLO mode.`}
    >
      {chats.map((permission) => (
        <ListRow
          key={permission.id}
          label={permission.phrase}
          description={permission.chat}
          disabled={busy || !canSet}
          onPress={() =>
            void Dialog.confirm({
              title: gt`Ask again in this chat?`,
              message: `${permission.phrase} · ${permission.chat}`,
              confirmText: gt`Take away`,
              onConfirm: () => void remove(permission),
            })
          }
        />
      ))}
    </ListSection>
  );
}
