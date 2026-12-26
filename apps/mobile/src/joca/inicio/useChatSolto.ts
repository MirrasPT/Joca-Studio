// Joca Studio (M-INICIO): «Novo chat» solto a partir do Início, como o botão do topo da barra do
// computador (`apps/web/src/joca/sidebar/useLooseChat.ts`). Abre a pasta sem projeto do servidor
// (`openScratch`) no ambiente do filtro, ou no primeiro ligado que a ofereça; o ambiente troca-se
// depois no rascunho («on <ambiente>»).
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useRef } from "react";

import * as Dialog from "../../components/ui/Dialog";
import { resolveNewTaskScratchOption } from "../../features/threads/new-task-project-selection";
import { useServerConfigs } from "../../state/entities";
import { projectEnvironment } from "../../state/projects";
import { useAtomCommand } from "../../state/use-atom-command";
import { useRemoteConnectionStatus } from "../../state/use-remote-environment-registry";

export function useChatSolto(
  selectedEnvironmentId: EnvironmentId | null,
  abrirRascunho: (project: EnvironmentProject) => void,
) {
  const gt = useGT();
  const { connectedEnvironments } = useRemoteConnectionStatus();
  const serverConfigs = useServerConfigs();
  const openScratch = useAtomCommand(projectEnvironment.openScratch, { reportFailure: false });
  const emCurso = useRef(false);
  const opcao = resolveNewTaskScratchOption({
    environments: connectedEnvironments,
    serverConfigs,
    selectedEnvironmentId,
  });
  const iniciar = async () => {
    if (opcao === null || !opcao.ready || emCurso.current) return;
    emCurso.current = true;
    const result = await openScratch({ environmentId: opcao.environmentId, input: {} });
    emCurso.current = false;
    if (result._tag === "Success") {
      abrirRascunho(result.value);
      return;
    }
    if (isAtomCommandInterrupted(result)) return;
    const error = squashAtomCommandFailure(result);
    Dialog.alert(
      gt`Could not start without a project`,
      error instanceof Error
        ? error.message
        : gt`The folder for threads without a project could not be created.`,
    );
  };
  return {
    /** Some machine offers a folder without a project (connected or not yet). */
    disponivel: opcao !== null,
    pronto: opcao?.ready === true,
    iniciar,
  } as const;
}
