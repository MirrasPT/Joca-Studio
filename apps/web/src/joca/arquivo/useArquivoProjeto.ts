// Joca Studio — Arquivo: arquivar um projeto leva os chats dele para o arquivo; desarquivar devolve
// apenas o projeto (os chats ficam no arquivo). Chats a correr não se arquivam e ficam na barra.

import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { threadRuntimeCanArchive } from "@t3tools/client-runtime/state/models";
import { useRouter } from "@tanstack/react-router";
import { msg, part, plural, useMessages } from "gt-react";

import { stackedThreadToast, toastManager } from "../../components/ui/toast";
import { useProjectGroupUpdate } from "../../hooks/useProjectGroupUpdate";
import type { SidebarProjectGroupMember } from "../../sidebarProjectGrouping";
import { refreshArchivedThreadsForEnvironment } from "../../lib/archivedThreadsState";
import { threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { resolveThreadRouteRef } from "../../threadRoutes";
// JOCA: ARQ-P
import {
  desarquivarQuandoLigar,
  type PedidoDeArquivo,
} from "@t3tools/client-runtime/state/joca-arquivo-pendente";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { readEnvironment } from "../../state/environments";
import { arquivoPendente } from "./arquivoPendente";
import { ePastaDeAssistente } from "../sidebar/foraDosChats";
import { useAtomValue } from "@effect/atom-react";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import { useProjects, useServerConfigs } from "../../state/entities";
import { environmentPresentations } from "../../state/presentation";
import { useEnvironmentsWithScope } from "../../state/session";

type MembroDoProjeto = Pick<SidebarProjectGroupMember, "environmentId" | "id" | "environmentLabel">;

interface ChatAArquivar {
  readonly environmentId: EnvironmentId;
  readonly id: ThreadId;
  readonly runtime: Parameters<typeof threadRuntimeCanArchive>[0];
}

// JOCA: ARQ-P — uma máquina desligada recebe o pedido quando voltar a ligar.
const ligada = (environmentId: EnvironmentId) => {
  const environment = readEnvironment(environmentId);
  return environment?.connection.phase === "connected" && environment.serverConfig !== null;
};

// Resolved at call time (`m`), so the toast is in the language on screen.
const AVISO_PENDENTE = msg("Machines that are off will be updated when they reconnect.");

const pedidoDe = (
  tipo: PedidoDeArquivo["tipo"],
  environmentId: EnvironmentId,
  id: string,
  arquivado: boolean,
  em: string,
): PedidoDeArquivo => ({ tipo, environmentId, id, arquivado, em });

/**
 * JOCA: ARQ-P — quem pode arquivar: cada máquina ligada tem de o permitir; uma desligada não
 * bloqueia, porque recebe o pedido quando voltar.
 */
export function usePodeArquivarProjeto() {
  const presentations = useAtomValue(environmentPresentations.presentationsAtom);
  const serverConfigs = useServerConfigs();
  const environments = [...new Set(useProjects().map((project) => project.environmentId))].map(
    (environmentId) => ({ environmentId }),
  );
  const operaveis = useEnvironmentsWithScope(environments, AuthOrchestrationOperateScope);
  return (members: ReadonlyArray<Pick<MembroDoProjeto, "environmentId" | "id">>) =>
    members.every(
      ({ environmentId, id }) =>
        // A machine refuses an assistant's folder. One that is off would only refuse later, after
        // the folder's chats had been archived.
        !ePastaDeAssistente(environmentId, id) &&
        (presentations.get(environmentId)?.connection.phase !== "connected" ||
          (operaveis.has(environmentId) &&
            serverConfigs.get(environmentId)?.environment.capabilities.projectOrganization ===
              true)),
    );
}

export function useArquivoProjeto() {
  const m = useMessages();
  const router = useRouter();
  const { updateProjectGroup } = useProjectGroupUpdate();
  const archiveThread = useOrchestrationCommand(threadEnvironment.archive, {
    reportFailure: false,
  });

  const refrescar = (environmentIds: Iterable<EnvironmentId>) => {
    for (const environmentId of new Set(environmentIds))
      refreshArchivedThreadsForEnvironment(environmentId);
  };

  const arquivarProjeto = async (
    members: ReadonlyArray<MembroDoProjeto>,
    chats: ReadonlyArray<ChatAArquivar>,
  ): Promise<boolean> => {
    // JOCA: ARQ-P
    const em = new Date().toISOString();
    const ligados = members.filter((member) => ligada(member.environmentId));
    const desligados = members.filter((member) => !ligada(member.environmentId));
    // The project first, so every chat archived with it has an archive time at or after the project's.
    if (ligados.length > 0) {
      const result = await updateProjectGroup(
        ligados,
        { archived: true },
        m(msg("Failed to archive project")),
      );
      if (result._tag === "Failure") return false;
    }
    const aCorrer = chats.filter((chat) => !threadRuntimeCanArchive(chat.runtime));
    const pendentes = chats.filter(
      (chat) => threadRuntimeCanArchive(chat.runtime) && !ligada(chat.environmentId),
    );
    arquivoPendente.juntar(appAtomRegistry, [
      ...desligados.map((member) => pedidoDe("projeto", member.environmentId, member.id, true, em)),
      ...pendentes.map((chat) => pedidoDe("chat", chat.environmentId, chat.id, true, em)),
    ]);
    let falhas = 0;
    for (const chat of chats) {
      if (!threadRuntimeCanArchive(chat.runtime) || !ligada(chat.environmentId)) continue;
      const archived = await archiveThread({
        environmentId: chat.environmentId,
        input: { threadId: chat.id },
      });
      if (archived._tag === "Failure") falhas += 1;
    }
    refrescar(members.map((member) => member.environmentId));
    const rota = resolveThreadRouteRef(
      router.state.matches[router.state.matches.length - 1]?.params ?? {},
    );
    if (
      rota !== null &&
      chats.some(
        (chat) =>
          chat.id === rota.threadId &&
          chat.environmentId === rota.environmentId &&
          threadRuntimeCanArchive(chat.runtime),
      )
    ) {
      void router.navigate({ to: "/" });
    }
    const avisos = [
      aCorrer.length > 0
        ? m(
            msg`${plural(
              { count: aCorrer.length },
              {
                one: part`${{ count: aCorrer.length }} chat is still running and stays in the sidebar.`,
                other: part`${{ count: aCorrer.length }} chats are still running and stay in the sidebar.`,
              },
            )}`,
          )
        : null,
      falhas > 0
        ? m(
            msg`${plural(
              { count: falhas },
              {
                one: part`${{ count: falhas }} chat could not be archived.`,
                other: part`${{ count: falhas }} chats could not be archived.`,
              },
            )}`,
          )
        : null,
      // JOCA: ARQ-P
      desligados.length > 0 || pendentes.length > 0 ? m(AVISO_PENDENTE) : null,
    ].filter((aviso) => aviso !== null);
    toastManager.add(
      stackedThreadToast({
        type: falhas > 0 ? "warning" : "success",
        title: m(msg("Project archived")),
        description:
          avisos.length > 0 ? avisos.join(" ") : m(msg("Find it in Archive, with its chats.")),
      }),
    );
    return true;
  };

  const desarquivarProjeto = async (members: ReadonlyArray<MembroDoProjeto>): Promise<boolean> => {
    // JOCA: ARQ-P — só desarquiva o projeto; os chats arquivados mantêm-se sempre no arquivo.
    const ligados = members.filter((member) => ligada(member.environmentId));
    const desligados = members.filter((member) => !ligada(member.environmentId));
    if (ligados.length > 0) {
      const result = await updateProjectGroup(
        ligados,
        { archived: false },
        m(msg("Failed to unarchive project")),
      );
      if (result._tag === "Failure") return false;
    }
    desarquivarQuandoLigar(appAtomRegistry, arquivoPendente, desligados, new Date().toISOString());
    refrescar(members.map((member) => member.environmentId));
    toastManager.add(
      stackedThreadToast({
        type: "success",
        title: m(msg("Project restored")),
        ...(desligados.length > 0 ? { description: m(AVISO_PENDENTE) } : {}),
      }),
    );
    return true;
  };

  return { arquivarProjeto, desarquivarProjeto };
}
