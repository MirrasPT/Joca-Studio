import type { OwnersOnMachine } from "@t3tools/client-runtime/state/joca-calados";
import { AsyncResult, Atom } from "effect/reactivity";

import { environmentCatalog } from "../../connection/catalog";
import { environmentProjects } from "../../state/projects";
import { environmentShell } from "../../state/shell";
import { assistentesAoVivo } from "../rotinas/assistentes";

/** The projects and assistants of every machine this phone knows. */
export const donosAtom = Atom.make((get): ReadonlyArray<OwnersOnMachine> => {
  const catalogo = get(environmentCatalog.catalogValueAtom);
  const projetos = get(environmentProjects.projectsAtom);
  return [...catalogo.entries.keys()].map((environmentId) => {
    const ligada = catalogo.isReady && get(environmentShell.statusAtom(environmentId)) === "live";
    const assistentes = ligada
      ? AsyncResult.getOrElse(get(assistentesAoVivo({ environmentId, input: {} })), () => null)
      : null;
    return {
      environmentId,
      projects: ligada
        ? new Set(
            projetos
              .filter((projeto) => projeto.environmentId === environmentId)
              .map(({ id }) => id),
          )
        : null,
      assistants: assistentes && new Set(assistentes.assistants.map(({ id }) => id)),
    };
  });
}).pipe(Atom.withLabel("joca:avisos:donos"));
