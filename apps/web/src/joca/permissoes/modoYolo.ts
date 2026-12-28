import { pickChatMode, yoloInChat } from "@t3tools/client-runtime/state/joca-permissoes";
import type { EnvironmentId, RuntimeMode, ThreadId } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { ZapIcon } from "lucide-react";

import type { RuntimeModeOption } from "../../components/chat/ComposerFooterControls";
import {
  type PermissionMode,
  runtimeModeDenial,
  YOLO_LABEL,
} from "../../components/chat/runtimeModeConfig";
import { ensureLocalApi } from "../../localApi";
import { useManagedPolicy } from "../../state/managedPolicy";
import { avisarSeFalhou } from "../assistente/avisos/rpc";
import { setChatYolo, useCanSet, usePermissions } from "./rpc";

/** The mode picker of one chat, with YOLO beside the provider's modes where it can be turned on. */
export function useYoloMode(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId | null;
  readonly runtimeMode: RuntimeMode;
  readonly options: ReadonlyArray<RuntimeModeOption<RuntimeMode>>;
  readonly onChange: (mode: RuntimeMode) => void;
  /** The model picker holds the modes too, and would cover the question. */
  readonly closePicker: () => void;
}): {
  readonly mode: PermissionMode;
  readonly options: ReadonlyArray<RuntimeModeOption>;
  readonly onChange: (mode: PermissionMode) => void;
} {
  const gt = useGT();
  const messages = useMessages();
  const { environmentId, threadId, runtimeMode, options, onChange, closePicker } = props;
  const yolo = yoloInChat(usePermissions(environmentId).data?.yolo, threadId);
  const canSet = useCanSet(environmentId);
  const disabledReason = runtimeModeDenial(
    useManagedPolicy(environmentId),
    "full-access",
    messages,
  );
  if (yolo === null || threadId === null || (!canSet && !yolo.on)) {
    return {
      mode: runtimeMode,
      options,
      onChange: (mode) => {
        if (mode !== "yolo") onChange(mode);
      },
    };
  }

  const description = gt`In this chat, you are only asked about payments. Publishing and deleting go ahead without asking.`;
  const setYolo = async (on: boolean) =>
    avisarSeFalhou(
      on ? gt`Couldn't turn on YOLO mode` : gt`Couldn't turn off YOLO mode`,
      await setChatYolo(environmentId, { threadId, on }),
    );
  return {
    mode: yolo.on ? "yolo" : runtimeMode,
    options: [
      ...options,
      {
        mode: "yolo",
        label: YOLO_LABEL,
        description,
        icon: ZapIcon,
        ...(disabledReason === undefined ? {} : { disabledReason }),
      },
    ],
    onChange: (picked) =>
      void pickChatMode({
        yolo,
        picked,
        current: runtimeMode,
        explain: () => {
          closePicker();
          return ensureLocalApi().dialogs.confirm(`${gt`Turn on YOLO mode?`}\n${description}`);
        },
        setYolo,
        setMode: onChange,
      }),
  };
}
