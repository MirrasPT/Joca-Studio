import { managedRuntimeModeDenial } from "@t3tools/client-runtime/contract-labels";
import { pickChatMode, yoloInChat } from "@t3tools/client-runtime/state/joca-permissoes";
import type { EnvironmentId, RuntimeMode, ThreadId } from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { useGT, useMessages } from "gt-react-native";

import * as Dialog from "../../components/ui/Dialog";
import { environmentServerConfigsAtom } from "../../state/server";
import { setChatYolo, useCanSet, usePermissions } from "./rpc";

/** The same word in every language. */
export const YOLO_LABEL = "YOLO";

export function useChatYolo(environmentId: EnvironmentId, threadId: ThreadId | null) {
  return yoloInChat(usePermissions(environmentId).data?.yolo, threadId);
}

/** YOLO beside the provider's modes in one chat's picker, or null where it cannot be turned on. */
export function useYoloMode(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly runtimeMode: RuntimeMode;
  readonly onChange: (mode: RuntimeMode) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const { environmentId, threadId, runtimeMode, onChange } = props;
  const yolo = useChatYolo(environmentId, threadId);
  const canSet = useCanSet(environmentId);
  const policy = useAtomValue(environmentServerConfigsAtom).get(environmentId)?.managedPolicy;
  if (yolo === null || (!canSet && !yolo.on)) return null;

  const description = gt`In this chat, you are only asked about payments. Publishing and deleting go ahead without asking.`;
  return {
    on: yolo.on,
    description,
    disabledReason: managedRuntimeModeDenial(policy, "full-access", messages),
    pick: (picked: RuntimeMode | "yolo") =>
      pickChatMode({
        yolo,
        picked,
        current: runtimeMode,
        explain: () =>
          new Promise((resolve) => {
            void Dialog.confirm({
              title: gt`Turn on YOLO mode?`,
              message: description,
              confirmText: gt`Turn on`,
              onConfirm: () => resolve(true),
              onCancel: () => resolve(false),
            });
          }),
        setYolo: async (on) => {
          const result = await setChatYolo(environmentId, { threadId, on });
          if (result._tag === "Success") return true;
          Dialog.alert(
            on ? gt`Couldn't turn on YOLO mode` : gt`Couldn't turn off YOLO mode`,
            result.error,
          );
          return false;
        },
        setMode: onChange,
      }),
  };
}
