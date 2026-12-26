// Joca Studio — aplica os pedidos de arquivo (ARQ-P) a cada máquina quando ela volta a ligar.

import { sincronizarArquivoPendente } from "@t3tools/client-runtime/state/joca-arquivo-pendente";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { Atom, type AtomRegistry } from "effect/reactivity";
import { getMessages, msg } from "gt-react";

import { stackedThreadToast, toastManager } from "../../components/ui/toast";
import { refreshArchivedThreadsForEnvironment } from "../../lib/archivedThreadsState";
import { environmentPresentations } from "../../state/presentation";
import { projectEnvironment } from "../../state/projects";
import { threadEnvironment } from "../../state/threads";
import { arquivoPendente } from "./arquivoPendente";

const ligadaAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make(
    (get) =>
      get(environmentPresentations.presentationsAtom).get(environmentId)?.connection.phase ===
      "connected",
  ).pipe(Atom.withLabel(`joca-arquivo-pendente:ligada:${environmentId}`)),
);

const opcoes = { reportFailure: false, reportDefect: false } as const;

// No sistema gt, como o resto do Arquivo; `getMessages` resolve-os na língua do ecrã quando o aviso sai.
const RECUSADO_PROJETO = msg("A project could not be updated when its machine reconnected");
const RECUSADO_CHAT = msg("A chat could not be updated when its machine reconnected");

export function startArquivoPendente(registry: AtomRegistry.AtomRegistry): () => void {
  return sincronizarArquivoPendente({
    registry,
    arquivo: arquivoPendente,
    ligadaAtom,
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
    aoRecusar: (pedido) => {
      void getMessages().then((m) =>
        toastManager.add(
          stackedThreadToast({
            type: "warning",
            title: m(pedido.tipo === "projeto" ? RECUSADO_PROJETO : RECUSADO_CHAT),
          }),
        ),
      );
    },
  });
}
