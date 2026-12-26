// Joca Studio — Arquivo no telemóvel (ARQ): arquivar um projeto leva os chats dele para o arquivo;
// desarquivar devolve apenas o projeto (os chats ficam no arquivo). Chats a correr não se arquivam.

import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import {
  AuthOrchestrationOperateScope,
  type EnvironmentId,
  type ThreadId,
} from "@t3tools/contracts";

import * as Dialog from "../../components/ui/Dialog";
import { refreshArchivedThreadsForEnvironment } from "../../features/archive/useArchivedThreadSnapshots";
import { threadCanArchive } from "../../features/home/threadArchive";
import { projectEnvironment } from "../../state/projects";
import { readEnvironmentScope } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { jocaTexto_p, jocaTexto_t } from "../i18n/texto";
// JOCA: ARQ-P
import {
  desarquivarQuandoLigar,
  type PedidoDeArquivo,
} from "@t3tools/client-runtime/state/joca-arquivo-pendente";
import { appAtomRegistry } from "../../state/atom-registry";
import { arquivoPendente } from "./arquivoPendente";
import { maquinaLigadaAtom } from "./sincronizarArquivoPendente";

// JOCA: ARQ-P — uma máquina desligada recebe o pedido quando voltar a ligar.
const ligada = (environmentId: EnvironmentId) =>
  appAtomRegistry.get(maquinaLigadaAtom(environmentId));

const pedidoDe = (
  tipo: PedidoDeArquivo["tipo"],
  environmentId: EnvironmentId,
  id: string,
  arquivado: boolean,
  em: string,
): PedidoDeArquivo => ({ tipo, environmentId, id, arquivado, em });

type Projeto = Pick<EnvironmentProject, "environmentId" | "id" | "title" | "archivedAt">;

interface Chat {
  readonly environmentId: EnvironmentId;
  readonly id: ThreadId;
  readonly projectId: string;
}

const doProjeto = (projetos: readonly Projeto[], chat: Chat) =>
  projetos.find(
    (projeto) => projeto.environmentId === chat.environmentId && projeto.id === chat.projectId,
  );

// Built at run time, so the Babel language plugin cannot see them: translated here.
const plural = (n: number, um: string, varios: string) =>
  n === 1 ? jocaTexto_t(um) : jocaTexto_p(varios, [n]);

export function useArquivoProjeto() {
  const updateProject = useAtomCommand(projectEnvironment.update, { reportFailure: false });
  const archiveThread = useAtomCommand(threadEnvironment.archive, { reportFailure: false });

  // One machine at a time, stopping at the first failure, as the project settings do.
  const marcar = async (
    projetos: readonly Projeto[],
    archived: boolean,
    // JOCA: ARQ-P (o mesmo momento para o projeto e os chats, para os cancelar juntos)
    em: string,
  ): Promise<boolean> => {
    const desligados = projetos.filter((projeto) => !ligada(projeto.environmentId));
    if (archived) {
      arquivoPendente.juntar(
        appAtomRegistry,
        desligados.map((projeto) =>
          pedidoDe("projeto", projeto.environmentId, projeto.id, true, em),
        ),
      );
    } else {
      desarquivarQuandoLigar(appAtomRegistry, arquivoPendente, desligados, em);
    }
    for (const projeto of projetos) {
      if (!ligada(projeto.environmentId)) continue;
      if (!readEnvironmentScope(projeto.environmentId, AuthOrchestrationOperateScope)) {
        Dialog.alert(
          jocaTexto_t("Failed to update project"),
          jocaTexto_t("This connection can no longer change it."),
        );
        return false;
      }
      const result = await updateProject({
        environmentId: projeto.environmentId,
        input: { projectId: projeto.id, archived },
      });
      if (result._tag === "Failure") {
        if (!isAtomCommandInterrupted(result)) {
          const error = squashAtomCommandFailure(result);
          Dialog.alert(
            jocaTexto_p('Failed to update "{0}"', [projeto.title]),
            error instanceof Error ? error.message : jocaTexto_t("An error occurred."),
          );
        }
        return false;
      }
    }
    return true;
  };

  const refrescar = (projetos: readonly Projeto[]) => {
    for (const environmentId of new Set(projetos.map((projeto) => projeto.environmentId))) {
      refreshArchivedThreadsForEnvironment(environmentId);
    }
  };

  const arquivarProjeto = async (
    projetos: readonly Projeto[],
    chats: ReadonlyArray<Chat & { readonly runtime: Parameters<typeof threadCanArchive>[0] }>,
  ): Promise<boolean> => {
    // The project first, so every chat archived with it has an archive time at or after the project's.
    // JOCA: ARQ-P
    const em = new Date().toISOString();
    const haDesligadas =
      projetos.some((projeto) => !ligada(projeto.environmentId)) ||
      chats.some((chat) => !ligada(chat.environmentId));
    if (!(await marcar(projetos, true, em))) return false;
    const doGrupo = chats.filter((chat) => doProjeto(projetos, chat) !== undefined);
    let aCorrer = 0;
    let falhas = 0;
    for (const chat of doGrupo) {
      if (!threadCanArchive(chat.runtime)) {
        aCorrer += 1;
        continue;
      }
      // JOCA: ARQ-P
      if (!ligada(chat.environmentId)) {
        arquivoPendente.juntar(appAtomRegistry, [
          pedidoDe("chat", chat.environmentId, chat.id, true, em),
        ]);
        continue;
      }
      const result = await archiveThread({
        environmentId: chat.environmentId,
        input: { threadId: chat.id },
      });
      if (result._tag === "Failure") falhas += 1;
    }
    refrescar(projetos);
    const avisos = [
      aCorrer > 0
        ? plural(
            aCorrer,
            "1 chat is still running and stays in the list.",
            "{0} chats are still running and stay in the list.",
          )
        : null,
      falhas > 0
        ? plural(falhas, "1 chat could not be archived.", "{0} chats could not be archived.")
        : null,
      // JOCA: ARQ-P
      haDesligadas
        ? jocaTexto_t("Machines that are off will be updated when they reconnect.")
        : null,
    ].filter((aviso) => aviso !== null);
    if (avisos.length > 0) Dialog.alert(jocaTexto_t("Project archived"), avisos.join(" "));
    return true;
  };

  const desarquivarProjeto = async (projetos: readonly Projeto[]): Promise<boolean> => {
    // JOCA: ARQ — só desarquiva o projeto; os chats arquivados mantêm-se sempre no arquivo.
    if (!(await marcar(projetos, false, new Date().toISOString()))) return false;
    refrescar(projetos);
    return true;
  };

  return { arquivarProjeto, desarquivarProjeto };
}
