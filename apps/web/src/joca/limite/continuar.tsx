// Joca Studio — «Continuar com outro modelo» no aviso do limite. A pessoa escolhe a conta e o modelo, e a
// conversa segue no mesmo chat, com as permissões que já tinha.
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  jocaContasParaContinuar,
  jocaParadaPeloLimite,
} from "@t3tools/client-runtime/state/joca-limite";
import type { ThreadStructure } from "@t3tools/client-runtime/state/models";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { threadSupportsProviderHandoff } from "@t3tools/client-runtime/state/thread-workflows";
import type { EnvironmentId, ProviderInstanceId, ServerProvider } from "@t3tools/contracts";
import { msg, useGT, useMessages } from "gt-react";
import { type ReactNode, useState } from "react";

import { ProviderModelPicker } from "../../components/chat/ProviderModelPicker";
import { toastManager } from "../../components/ui/toast";
import { useComposerDraftStore } from "../../composerDraftStore";
import { useEnvironmentSettings } from "../../hooks/useSettings";
import { newMessageId } from "../../lib/utils";
import { getCustomModelOptionsByInstance } from "../../modelSelection";
import { providerInstanceEntriesFor } from "../../providerInstances";
import { threadEnvironment } from "../../state/threads";
import { useChatDeAssistente } from "../permissoes/AvisoDeLeitura";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";

/** Read on render: a limit that resets shows up with the next change on screen. */
function accountsNow(input: Omit<Parameters<typeof jocaContasParaContinuar>[0], "now">) {
  return jocaContasParaContinuar({ ...input, now: Date.now() });
}

/** Null unless a usage limit stopped the chat and another account or model has something left. */
export function useContinuarComOutroModelo(input: {
  readonly environmentId: EnvironmentId;
  readonly projection: ThreadStructure | null;
  readonly providers: ReadonlyArray<ServerProvider>;
}): ReactNode {
  const gt = useGT();
  const m = useMessages();
  const settings = useEnvironmentSettings(input.environmentId);
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });
  const [sendingThreadId, setSendingThreadId] = useState<string | null>(null);

  const { environmentId, projection, providers } = input;
  const run = projection === null ? null : jocaParadaPeloLimite(projection);
  const ofAssistant = useChatDeAssistente(
    projection === null ? null : scopeThreadRef(environmentId, projection.thread.id),
    projection?.thread.projectId ?? null,
  );
  if (projection === null || run === null) return null;
  const { thread } = projection;
  const accounts = accountsNow({
    providers,
    settings,
    projectId: thread.projectId,
    stopped: run.modelSelection,
    runtimeMode: thread.runtimeMode,
    interactionMode: thread.interactionMode,
    canHandOff: threadSupportsProviderHandoff(projection),
    ofAssistant,
  });
  const first = accounts[0];
  if (first === undefined) return null;
  const offered = new Map(
    accounts.map((account) => [
      account.provider.instanceId,
      new Set(account.models.map((model) => model.slug)),
    ]),
  );
  const modelOptions = new Map(
    [...getCustomModelOptionsByInstance(settings, providers)].map(([instanceId, models]) => [
      instanceId,
      models.filter((model) => offered.get(instanceId)?.has(model.slug) === true),
    ]),
  );

  const goOn = async (instanceId: ProviderInstanceId, model: string) => {
    const modelSelection = { instanceId, model };
    setSendingThreadId(thread.id);
    const result = await startTurn({
      environmentId,
      input: {
        threadId: thread.id,
        manualContinuationOfRunId: run.id,
        modelSelection,
        message: { messageId: newMessageId(), role: "user", text: "", attachments: [] },
        runtimeMode: thread.runtimeMode,
        interactionMode: thread.interactionMode,
        dispatchMode: "start",
      },
    });
    setSendingThreadId(null);
    if (result._tag === "Failure") {
      if (isAtomCommandInterrupted(result)) return;
      toastManager.add({
        type: "error",
        title: m(msg("Could not continue with another model.")),
        description: thrownErrorMessage(squashAtomCommandFailure(result), m) ?? undefined,
      });
      return;
    }
    // The composer keeps a model picked there, which would send the next message to the spent one.
    useComposerDraftStore
      .getState()
      .setModelSelection(scopeThreadRef(environmentId, thread.id), modelSelection, {
        explicit: true,
      });
  };

  return (
    <ProviderModelPicker
      environmentId={environmentId}
      activeInstanceId={first.provider.instanceId}
      model={first.models[0]!.slug}
      lockedProvider={null}
      instanceEntries={providerInstanceEntriesFor(providers, settings, thread.projectId).filter(
        (entry) => offered.has(entry.instanceId),
      )}
      modelOptionsByInstance={modelOptions}
      isComposerOwned={false}
      size="xs"
      disabled={sendingThreadId === thread.id}
      triggerLabel={gt`Continue with another model`}
      triggerAriaLabel={gt`Continue with another model`}
      onInstanceModelChange={(instanceId, model) => void goOn(instanceId, model)}
    />
  );
}
