// JOCA: VOZ-LIVE — what the conversation needs to know about its chat, read from the app's state,
// so it does not matter whether the chat is on screen.
import { useAtomValue } from "@effect/atom-react";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { permissionForVoice } from "@t3tools/client-runtime/state/joca-permissoes";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  deriveLatestThreadRun,
  deriveRunlessWorkStartedAt,
  deriveThreadStructureRuntime,
} from "@t3tools/client-runtime/state/thread-execution";
import { derivePendingThreadRequests } from "@t3tools/client-runtime/state/thread-requests";
import { AuthOrchestrationOperateScope, type ScopedThreadRef } from "@t3tools/contracts";
import type { PedidoPorVoz } from "@t3tools/shared/jocaConversa";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { useGT, useMessages } from "gt-react";
import { useState } from "react";

import { useNowAfterDeadlines } from "~/hooks/useDeadline";
import { useStableCallback } from "~/hooks/useStableCallback";
import { deriveTimelineWorking } from "../../components/ChatView.logic";
import { toastManager } from "../../components/ui/toast";
import { useComposerDraftStore } from "../../composerDraftStore";
import { useEnvironmentSettings } from "../../hooks/useSettings";
import {
  deriveCanInterruptRunningThread,
  derivePendingApprovals,
  derivePendingUserInputs,
  derivePhase,
} from "../../session-logic";
import {
  resolveThreadDetailRef,
  useProject,
  useQuietThreadProjection,
  useQuietThreadShell,
  useQuietThreadVisibleTurnItems,
  useThreadStatus,
} from "../../state/entities";
import { useEnvironmentScope } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { DEFAULT_INTERACTION_MODE } from "../../types";
import { leituraDaMaquinaAtom } from "../assistentes/dados";
import { permissionLabel } from "../permissoes/rotulos";
import { decidePermissionByVoice, useCanDecide, usePermissions } from "../permissoes/rpc";
import { useRespostaDoTurno } from "./useRespostaDoTurno";
import { textoDoEcra } from "~/joca/i18n/texto";

export function useChatDaConversa(chat: ScopedThreadRef, aEnviar: boolean) {
  const gt = useGT();
  const { environmentId, threadId } = chat;
  const shell = useQuietThreadShell(chat);
  const rascunho = useComposerDraftStore((store) => store.getDraftSessionByRef(chat));
  const detailRef = resolveThreadDetailRef(chat, {
    shellExists: shell !== null,
    waitForShell: rascunho !== null,
  });
  const projecao = useQuietThreadProjection(detailRef)?.projection ?? null;
  const itens = useQuietThreadVisibleTurnItems(detailRef);
  const { turno, texto: resposta } = useRespostaDoTurno(detailRef, itens);
  const runtime = projecao === null ? null : deriveThreadStructureRuntime(projecao);
  const noServidor = shell !== null || projecao !== null;
  // A new chat can also read as deleted before it exists: only one seen here can be gone.
  const [existiu, setExistiu] = useState(noServidor);
  if (noServidor && !existiu) setExistiu(true);
  const estado = useThreadStatus(detailRef);
  /** Archived or deleted, here or elsewhere. A dropped link keeps what was last seen. */
  const acabado =
    shell?.archivedAt != null ||
    projecao?.thread.archivedAt != null ||
    projecao?.thread.deletedAt != null ||
    (existiu && estado === "deleted");
  const projectId = shell?.projectId ?? projecao?.thread.projectId ?? rascunho?.projectId ?? null;
  const projeto = useProject(projectId === null ? null : scopeProjectRef(environmentId, projectId));
  const settings = useEnvironmentSettings(environmentId);
  const modoDaCaixa = useComposerDraftStore(
    (store) => store.getComposerDraft(chat)?.runtimeMode ?? null,
  );
  const podeOperar = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const pedidos = projecao === null ? null : derivePendingThreadRequests(projecao);
  const interrompe = useOrchestrationCommand(threadEnvironment.interruptTurn, {
    reportFailure: false,
  });
  const parar = useStableCallback(() => {
    if (!podeOperar) return;
    void interrompe({ environmentId, input: { threadId } }).then((result) => {
      if (result._tag !== "Failure" || isAtomCommandInterrupted(result)) return;
      const erro = squashAtomCommandFailure(result);
      toastManager.add({
        type: "error",
        title: gt`Failed to interrupt the current turn.`,
        description: erro instanceof Error ? textoDoEcra(erro.message) : textoDoEcra(String(erro)),
      });
    });
  });

  // A permission request made in this chat, which the voice says and takes a «yes» or «no» to.
  const permissoes = usePermissions(environmentId);
  const podeResponder = useCanDecide(environmentId);
  const assistentes = useAtomValue(leituraDaMaquinaAtom(environmentId))?.snapshot?.assistants;
  const messages = useMessages();
  const todos = permissoes.data?.requests ?? [];
  const agora = useNowAfterDeadlines(todos.map(({ expiresAt }) => Date.parse(expiresAt)));
  const aPedir = podeResponder ? permissionForVoice(todos, threadId, agora) : null;
  let permissao: PedidoPorVoz | null = null;
  if (aPedir !== null) {
    const { request } = aPedir;
    const rotulo = permissionLabel(request.capability, request.target, messages);
    permissao = {
      id: request.id,
      porVoz: aPedir.byVoice,
      quem: assistentes?.find(({ id }) => id === request.assistantId)?.name ?? null,
      acao: rotulo.charAt(0).toLowerCase() + rotulo.slice(1),
      detalhe: request.description,
    };
  }
  const responderPermissao = useStableCallback(
    async (requestId: string, decision: "once" | "decline") => {
      const input = { requestId, decision, threadId };
      return (await decidePermissionByVoice(environmentId, input))._tag === "Success";
    },
  );

  return {
    permissao,
    responderPermissao,
    noServidor,
    acabado,
    titulo: shell?.title ?? null,
    projectId,
    projectName: projeto?.title ?? null,
    runtimeMode:
      modoDaCaixa ??
      shell?.runtimeMode ??
      resolveProjectSettings(settings, projectId).settings.defaultRuntimeMode,
    interactionMode:
      shell?.interactionMode ?? rascunho?.interactionMode ?? DEFAULT_INTERACTION_MODE,
    aTrabalhar: deriveTimelineWorking({
      phase: derivePhase(runtime),
      isSendBusy: aEnviar,
      // Compaction only happens while the turn already counts as working.
      isCompacting: false,
      runlessWorkStartedAt: projecao === null ? null : deriveRunlessWorkStartedAt(projecao),
    }),
    turno,
    resposta,
    pergunta:
      (pedidos && derivePendingApprovals(pedidos.approvals)[0]?.requestId) ??
      (pedidos && derivePendingUserInputs(pedidos.userInputs)[0]?.requestId) ??
      (shell?.hasPendingUserInput === true ? "pergunta" : null),
    corrida: projecao === null ? null : deriveLatestThreadRun(projecao),
    itens,
    podeParar: podeOperar && deriveCanInterruptRunningThread(noServidor, runtime),
    parar,
  };
}
