// Joca Studio — says, where a model is chosen, that only Claude is stopped before it reads a file.
import { scheduledTaskDefaultModel } from "@t3tools/client-runtime/scheduled-task-model";
import { paiDoBot } from "@t3tools/client-runtime/state/joca-bots";
import {
  jocaAvisoDeLeitura,
  jocaChatDeAssistente,
} from "@t3tools/client-runtime/state/joca-permissoes";
import type { EnvironmentId, ProjectId, ServerProvider, ThreadId } from "@t3tools/contracts";
import { serveParaAssistentes } from "@t3tools/shared/jocaFornecedores";
import { useGT } from "gt-react-native";

import { AppText as Text } from "../../components/ui/AppText";
import type { ModelOption } from "../../lib/modelOptions";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { useEnvironmentServerConfig, useThreadShell } from "../../state/entities";
import { useComposerDraft } from "../../state/use-composer-drafts";
import { useListaDosAssistentes } from "../assistentes/dados";

/** Nothing for Claude, or while the provider is not known. */
export function AvisoDeLeitura(props: {
  readonly provider: ServerProvider | null | undefined;
  readonly className: string;
}) {
  const gt = useGT();
  const aviso = jocaAvisoDeLeitura(props.provider);
  if (aviso === null) return null;
  const { provider } = aviso;
  if (aviso.outOfAssistants === true) {
    return (
      <Text className={props.className}>
        {gt`${{ provider }} doesn't work in assistants yet. Choose another model to continue.`}
      </Text>
    );
  }
  return (
    <Text className={props.className}>
      {provider === null
        ? gt`With Codex or Antigravity, an assistant can read any file on this computer, including saved keys and passwords, without asking you.`
        : gt`With ${{ provider }}, an assistant can read any file on this computer, including saved keys and passwords, without asking you.`}
    </Text>
  );
}

/** Whether a chat, open or still a draft, is an assistant's or one of its bots. */
export function useChatDeAssistente(
  chat: { readonly environmentId: EnvironmentId; readonly threadId: ThreadId },
  projectId: ProjectId | null,
): boolean {
  const shell = useThreadShell(chat);
  const { homes } = useListaDosAssistentes();
  return jocaChatDeAssistente(homes, {
    environmentId: chat.environmentId,
    threadId: chat.threadId,
    projectId,
    launcher: shell === null ? null : paiDoBot(shell),
  });
}

/** A model list for an assistant: what it cannot use stays in sight, off, and says why. */
export function useSoOsDosAssistentes(): (
  options: ReadonlyArray<ModelOption>,
) => ReadonlyArray<ModelOption> {
  const gt = useGT();
  const motivo = gt`Not available in assistants yet`;
  return (options) =>
    options.map((option) =>
      serveParaAssistentes(option.providerDriver)
        ? option
        : { ...option, isUnavailable: true, subtitle: motivo },
    );
}

/** Above the composer of an assistant's chat or of one of its bots, whichever picker chose it. */
export function AvisoDeLeituraNoChat(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}) {
  const gt = useGT();
  const shell = useThreadShell(props);
  const draft = useComposerDraft(scopedThreadKey(props.environmentId, props.threadId));
  const config = useEnvironmentServerConfig(props.environmentId);
  const providers = config?.providers;
  const deAssistente = useChatDeAssistente(props, shell?.projectId ?? null);
  if (!deAssistente) return null;
  const servem = config && {
    ...config,
    providers: config.providers.filter(({ driver }) => serveParaAssistentes(driver)),
  };
  // Nothing here can run it: what is missing matters more than what the chosen one can read.
  if (providers?.length && scheduledTaskDefaultModel(servem, null) === null) {
    return (
      <Text className="px-4 pb-2 text-xs text-warning-foreground">
        {gt`No model on this computer works in assistants yet. Set up Claude, Codex, OpenCode or Antigravity.`}
      </Text>
    );
  }
  const instanceId = (draft.modelSelection ?? shell?.modelSelection)?.instanceId;
  return (
    <AvisoDeLeitura
      provider={providers?.find((provider) => provider.instanceId === instanceId)}
      className="px-4 pb-2 text-xs text-warning-foreground"
    />
  );
}
