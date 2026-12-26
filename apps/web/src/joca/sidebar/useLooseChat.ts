// Joca Studio — A7.1: o botão «Novo chat» do topo da barra por pastas abre um chat solto,
// no projeto sem pasta que o servidor do T3 já cria em `scratch` dos dados (`useScratchProject`).
// Os chats de um projeto abrem-se no lápis da própria pasta.

import { useSidebar } from "../../components/ui/sidebar";
import { useScratchProject } from "../../hooks/useScratchProject";
import { usePrimaryEnvironmentId } from "../../state/environments";

export function useLooseChat(): { readonly start: () => void; readonly disabled: boolean } {
  const { isMobile, setOpenMobile } = useSidebar();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const { scratchEnvironmentId, startScratchThread } = useScratchProject();
  const environmentId = scratchEnvironmentId(primaryEnvironmentId);
  return {
    // A server that offers no scratch folder cannot hold a chat without a project.
    disabled: environmentId === null,
    start: () => {
      if (environmentId === null) return;
      if (isMobile) setOpenMobile(false);
      void startScratchThread(environmentId);
    },
  };
}

/** Rótulos dos dois botões de ícone do topo da barra por pastas (`SidebarThreadHeader`, A7.1). */
export const JOCA_HEADER_LABELS = { newProject: "New project", newThread: "New thread" } as const;
