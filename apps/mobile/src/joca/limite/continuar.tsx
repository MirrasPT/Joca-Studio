// Joca Studio — «Continuar com outro modelo» no aviso do limite, no telemóvel. A pessoa escolhe a conta e o
// modelo, e a conversa segue no mesmo chat, com as permissões que já tinha.
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  jocaContasParaContinuar,
  jocaParadaPeloLimite,
} from "@t3tools/client-runtime/state/joca-limite";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { threadSupportsProviderHandoff } from "@t3tools/client-runtime/state/thread-workflows";
import { type EnvironmentId, MessageId, type ModelSelection } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { type ReactNode, useState } from "react";
import { Pressable } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { Menu } from "../../components/ui/Menu";
import { buildModelOptions, groupByProvider } from "../../lib/modelOptions";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { uuidv4 } from "../../lib/uuid";
import { useEnvironmentServerConfig } from "../../state/entities";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { updateComposerDraftSettings } from "../../state/use-composer-drafts";
import { useQuietThreadStructure } from "../../state/use-thread-detail";
import { useChatDeAssistente } from "../permissoes/AvisoDeLeitura";

/** Read on render: a limit that resets shows up with the next change on screen. */
function accountsNow(input: Omit<Parameters<typeof jocaContasParaContinuar>[0], "now">) {
  return jocaContasParaContinuar({ ...input, now: Date.now() });
}

/** Null unless a usage limit stopped the chat and another account or model has something left. */
export function useContinuarComOutroModelo(
  thread: EnvironmentThreadShell,
  environmentId: EnvironmentId,
): ReactNode {
  const gt = useGT();
  const m = useMessages();
  const serverConfig = useEnvironmentServerConfig(environmentId);
  const structure = useQuietThreadStructure(scopeThreadRef(environmentId, thread.id));
  const startTurn = useAtomCommand(threadEnvironment.startTurn, { reportFailure: false });
  const [sending, setSending] = useState(false);
  const ofAssistant = useChatDeAssistente({ environmentId, threadId: thread.id }, thread.projectId);

  const projection = structure?.projection;
  const run = projection === undefined ? null : jocaParadaPeloLimite(projection);
  if (serverConfig === null || projection === undefined || run === null) return null;
  const accounts = accountsNow({
    providers: serverConfig.providers,
    settings: serverConfig.settings,
    projectId: projection.thread.projectId,
    stopped: run.modelSelection,
    runtimeMode: projection.thread.runtimeMode,
    interactionMode: projection.thread.interactionMode,
    canHandOff: threadSupportsProviderHandoff(projection),
    ofAssistant,
  });
  const offered = new Map<string, Set<string>>(
    accounts.map((account) => [
      account.provider.instanceId,
      new Set(account.models.map((model) => model.slug)),
    ]),
  );
  // The picker's own names and hidden models.
  const groups = groupByProvider(
    buildModelOptions(serverConfig, null, undefined, projection.thread.projectId).filter(
      (option) => offered.get(option.providerKey)?.has(option.slug) === true,
    ),
  );
  if (groups.length === 0) return null;
  const choices = new Map(
    groups.flatMap((group) => group.models.map((model) => [model.key, model.selection] as const)),
  );

  const goOn = async (modelSelection: ModelSelection) => {
    setSending(true);
    const result = await startTurn({
      environmentId,
      input: {
        threadId: thread.id,
        manualContinuationOfRunId: run.id,
        modelSelection,
        message: { messageId: MessageId.make(uuidv4()), role: "user", text: "", attachments: [] },
        runtimeMode: projection.thread.runtimeMode,
        interactionMode: projection.thread.interactionMode,
        dispatchMode: "start",
      },
    });
    setSending(false);
    if (result._tag === "Failure") {
      if (isAtomCommandInterrupted(result)) return;
      const error = squashAtomCommandFailure(result);
      Dialog.alert(
        gt`Could not continue with another model.`,
        errorDisplayMessage(error, m) ?? gt`Try again.`,
      );
      return;
    }
    // A model picked in the composer would send the next message to the spent one.
    updateComposerDraftSettings(scopedThreadKey(environmentId, thread.id), {
      modelSelection: undefined,
    });
  };

  const modelActions = (models: (typeof groups)[number]["models"]) =>
    models.map((model) => ({ id: model.key, title: model.label }));

  return (
    <Menu
      accessibilityLabel={gt`Continue with another model`}
      actions={
        groups.length === 1
          ? modelActions(groups[0]!.models)
          : groups.map((group) => ({
              id: `account:${group.providerKey}`,
              title: group.providerLabel,
              subactions: modelActions(group.models),
            }))
      }
      onPressAction={({ nativeEvent }) => {
        const chosen = choices.get(nativeEvent.event);
        if (chosen !== undefined && !sending) void goOn(chosen);
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled: sending }}
        hitSlop={{ left: 8, right: 8 }}
        className="min-h-11 justify-center active:opacity-70"
      >
        <Text
          className={
            sending
              ? "text-sm font-t3-medium text-foreground-muted"
              : "text-sm font-t3-medium text-primary"
          }
        >
          {gt`Continue with another model`}
        </Text>
      </Pressable>
    </Menu>
  );
}
