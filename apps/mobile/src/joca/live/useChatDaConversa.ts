// JOCA: VOZ-LIVE — o que a conversa precisa de saber do chat, lido do estado da app, esteja ou não
// o chat no ecrã. As mesmas regras que a web (`useChatDaConversa`).
import { useAtomValue } from "@effect/atom-react";
import {
  atomDasRespostas,
  turnoDaConversa,
} from "@t3tools/client-runtime/joca/conversa-voz/resposta";
import type { ChatDaConversaPorVoz } from "@t3tools/client-runtime/joca/conversa-voz/conversa";
import { permissionForVoice } from "@t3tools/client-runtime/state/joca-permissoes";
import { runAtomCommand, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import {
  deriveLatestThreadRun,
  deriveRunlessWorkStartedAt,
  deriveThreadStructureRuntime,
  threadRuntimeHasInterruptibleRun,
} from "@t3tools/client-runtime/state/thread-execution";
import {
  AuthOrchestrationOperateScope,
  DEFAULT_PROVIDER_INTERACTION_MODE,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import type { PedidoPorVoz } from "@t3tools/shared/jocaConversa";
import { useMessages } from "gt-react-native";

import { useNowAfterDeadlines } from "../../lib/clock";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { appAtomRegistry } from "../../state/atom-registry";
import { useQuietThreadShell } from "../../state/entities";
import { useEnvironmentScopeDenied } from "../../state/session";
import { environmentThreadDetails, threadEnvironment } from "../../state/threads";
import { useComposerDraftSettings } from "../../state/use-composer-drafts";
import { useQuietThreadStructure, useQuietVisibleTurnItems } from "../../state/use-thread-detail";
import { permissionLabel } from "../permissoes/rotulos";
import { useAssistants, useCanDecide, usePermissions } from "../permissoes/rpc";

export function useChatDaConversa(ref: ScopedThreadRef) {
  const { environmentId, threadId } = ref;
  const shell = useQuietThreadShell(ref);
  const projecao = useQuietThreadStructure(ref)?.projection ?? null;
  const itens = useQuietVisibleTurnItems(ref);
  const { turno, respostas } = turnoDaConversa(itens);
  const resposta = useAtomValue(
    atomDasRespostas(environmentThreadDetails.assistantMessageTextAtom, ref, respostas),
  );
  const runtime =
    projecao === null ? (shell?.runtime ?? null) : deriveThreadStructureRuntime(projecao);
  const pendentes = useAtomValue(environmentThreadDetails.pendingRequestsAtom(ref));
  const estado = useAtomValue(environmentThreadDetails.statusAtom(ref));
  const rascunho = useComposerDraftSettings(scopedThreadKey(environmentId, threadId));
  const podeOperar = !useEnvironmentScopeDenied(environmentId, AuthOrchestrationOperateScope);

  // Um pedido de permissão feito neste chat, que a voz diz e a que se responde sim ou não.
  const permissoes = usePermissions(environmentId);
  const podeResponder = useCanDecide(environmentId);
  const assistentes = useAssistants(environmentId).data?.assistants;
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

  const chat: ChatDaConversaPorVoz = {
    aTrabalhar:
      threadRuntimeIsActive(runtime) ||
      (projecao !== null && deriveRunlessWorkStartedAt(projecao) !== null),
    turno,
    resposta,
    pergunta:
      pendentes?.approvals[0]?.requestId ??
      pendentes?.userInputs[0]?.requestId ??
      (shell?.hasPendingUserInput === true ? "pergunta" : null),
    permissao,
    corrida: projecao === null ? null : deriveLatestThreadRun(projecao),
    itens,
    podeParar: podeOperar && threadRuntimeHasInterruptibleRun(runtime),
  };

  return {
    chat,
    titulo: shell?.title ?? null,
    /** Arquivado ou apagado, aqui ou noutro lado. */
    acabado:
      shell?.archivedAt != null ||
      projecao?.thread.archivedAt != null ||
      projecao?.thread.deletedAt != null ||
      estado === "deleted",
    // Sem o chat carregado não se sabe o modo: nunca se envia com um mais permissivo por omissão.
    runtimeMode: rascunho.runtimeMode ?? projecao?.thread.runtimeMode ?? shell?.runtimeMode ?? null,
    interactionMode:
      rascunho.interactionMode ??
      projecao?.thread.interactionMode ??
      shell?.interactionMode ??
      DEFAULT_PROVIDER_INTERACTION_MODE,
    pararTrabalho: async () => {
      if (!podeOperar) return;
      const resultado = await runAtomCommand(
        appAtomRegistry,
        threadEnvironment.interruptTurn,
        { environmentId, input: { threadId } },
        { reportFailure: false },
      );
      if (resultado._tag === "Failure") throw squashAtomCommandFailure(resultado);
    },
  };
}
