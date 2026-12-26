// Joca Studio — aplica os pedidos de arquivo (ARQ-P) a cada máquina quando ela volta a ligar.

import { sincronizarArquivoPendente } from "@t3tools/client-runtime/state/joca-arquivo-pendente";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import { refreshArchivedThreadsForEnvironment } from "../../features/archive/useArchivedThreadSnapshots";
import { appAtomRegistry } from "../../state/atom-registry";
import { environmentPresentations } from "../../state/presentation";
import { projectEnvironment } from "../../state/projects";
import { threadEnvironment } from "../../state/threads";
import { arquivoPendente } from "./arquivoPendente";

export const maquinaLigadaAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make(
    (get) =>
      get(environmentPresentations.presentationsAtom).get(environmentId)?.connection.phase ===
      "connected",
  ).pipe(Atom.withLabel(`joca-arquivo-pendente:ligada:${environmentId}`)),
);

const opcoes = { reportFailure: false, reportDefect: false } as const;

export function installArquivoPendente(): () => void {
  const registry = appAtomRegistry;
  return sincronizarArquivoPendente({
    registry,
    arquivo: arquivoPendente,
    ligadaAtom: maquinaLigadaAtom,
    aplicar: async (pedido) => {
      const environmentId = pedido.environmentId as EnvironmentId;
      const result =
        pedido.tipo === "projeto"
          ? await runAtomCommand(
              registry,
              projectEnvironment.update,
              {
                environmentId,
                input: { projectId: pedido.id as ProjectId, archived: pedido.arquivado },
              },
              opcoes,
            )
          : await runAtomCommand(
              registry,
              pedido.arquivado ? threadEnvironment.archive : threadEnvironment.unarchive,
              { environmentId, input: { threadId: pedido.id as ThreadId } },
              opcoes,
            );
      return result._tag === "Success";
    },
    aoTerminar: (environmentIds) => {
      for (const environmentId of environmentIds)
        refreshArchivedThreadsForEnvironment(environmentId);
    },
  });
}
