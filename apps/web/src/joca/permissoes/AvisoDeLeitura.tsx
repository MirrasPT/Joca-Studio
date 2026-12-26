// Joca Studio — says, where a model is chosen, that only Claude is stopped before it reads a file.
import { useAtomValue } from "@effect/atom-react";
import { scheduledTaskDefaultModel } from "@t3tools/client-runtime/scheduled-task-model";
import { paiDoBot } from "@t3tools/client-runtime/state/joca-bots";
import {
  jocaAvisoDeLeitura,
  jocaChatDeAssistente,
} from "@t3tools/client-runtime/state/joca-permissoes";
import type {
  ProjectId,
  ProviderInstanceId,
  ScopedThreadRef,
  ServerProvider,
} from "@t3tools/contracts";
import { serveParaAssistentes } from "@t3tools/shared/jocaFornecedores";
import { useGT } from "gt-react";

import { useEnvironmentSettings } from "../../hooks/useSettings";
import { useThreadShell } from "../../state/entities";
import { providersIgnoringCheckedAtAtom } from "../../state/server";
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
      <p className={props.className}>
        {gt`${{ provider }} doesn't work in assistants yet. Choose another model to continue.`}
      </p>
    );
  }
  return (
    <p className={props.className}>
      {provider === null
        ? gt`With Codex or Antigravity, an assistant can read any file on this computer, including saved keys and passwords, without asking you.`
        : gt`With ${{ provider }}, an assistant can read any file on this computer, including saved keys and passwords, without asking you.`}
    </p>
  );
}

/** Whether a chat, open or still a draft, is an assistant's or one of its bots. */
export function useChatDeAssistente(
  threadRef: ScopedThreadRef | null,
  projectId: ProjectId | null,
): boolean {
  const shell = useThreadShell(threadRef);
  const { assistentes } = useListaDosAssistentes();
  if (threadRef === null) return false;
  const homes = assistentes.map(({ environmentId, assistente }) => ({
    environmentId,
    mainThreadId: assistente.mainThreadId,
    projectId: assistente.projectId,
  }));
  return jocaChatDeAssistente(homes, {
    ...threadRef,
    projectId,
    launcher: shell === null ? null : paiDoBot(shell),
  });
}

/** For a model picker: why a provider cannot be chosen for an assistant, or null. */
export function useMotivoForaDosAssistentes(
  providers: ReadonlyArray<ServerProvider>,
): (instanceId: ProviderInstanceId) => string | null {
  const gt = useGT();
  const motivo = gt`Not available in assistants yet`;
  return (instanceId) => {
    const provider = providers.find((candidate) => candidate.instanceId === instanceId);
    return serveParaAssistentes(provider?.driver ?? instanceId) ? null : motivo;
  };
}

/** Above the composer of an assistant's chat or of one of its bots, whichever picker chose it. */
export function AvisoDeLeituraNoChat(props: {
  readonly threadRef: ScopedThreadRef;
  readonly projectId: ProjectId | null;
  readonly provider: ServerProvider | null | undefined;
}) {
  const gt = useGT();
  const deAssistente = useChatDeAssistente(props.threadRef, props.projectId);
  const settings = useEnvironmentSettings(props.threadRef.environmentId);
  const providers = useAtomValue(providersIgnoringCheckedAtAtom(props.threadRef.environmentId));
  if (!deAssistente) return null;
  const servem = providers.filter(({ driver }) => serveParaAssistentes(driver));
  const nenhum = scheduledTaskDefaultModel({ settings, providers: servem }, null) === null;
  // Nothing here can run it: what is missing matters more than what the chosen one can read.
  return nenhum && providers.length > 0 ? (
    <p className="px-3 pb-2 text-warning-foreground text-xs">
      {gt`No model on this computer works in assistants yet. Set up Claude, Codex, OpenCode or Antigravity.`}
    </p>
  ) : (
    <AvisoDeLeitura
      provider={props.provider}
      className="px-3 pb-2 text-warning-foreground text-xs"
    />
  );
}
