import type { OwnersOnMachine } from "@t3tools/client-runtime/state/joca-calados";
import { Atom } from "effect/reactivity";

import { environmentProjects } from "../../state/projects";
import { environmentShell } from "../../state/shell";
import { listaDosAssistentesAtom } from "../assistentes/dados";

/** The projects and assistants of every machine this device knows. */
export const donosAtom = Atom.make((get): ReadonlyArray<OwnersOnMachine> => {
  const { assistentes, maquinas, porDescobrir } = get(listaDosAssistentesAtom);
  const projetos = get(environmentProjects.projectsAtom);
  return maquinas.map(({ environmentId, aviso }) => ({
    environmentId,
    projects:
      !porDescobrir && get(environmentShell.statusAtom(environmentId)) === "live"
        ? new Set(
            projetos
              .filter((projeto) => projeto.environmentId === environmentId)
              .map(({ id }) => id),
          )
        : null,
    assistants:
      !porDescobrir && aviso === null
        ? new Set(
            assistentes
              .filter((item) => item.environmentId === environmentId)
              .map(({ assistente }) => assistente.id),
          )
        : null,
  }));
}).pipe(Atom.withLabel("joca:avisos:donos"));
