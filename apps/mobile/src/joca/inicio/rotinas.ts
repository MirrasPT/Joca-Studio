import { useAtomValue } from "@effect/atom-react";
import Storage from "expo-sqlite/kv-store";
import { Atom } from "effect/reactivity";

import { appAtomRegistry } from "../../state/atom-registry";

export type GrupoDasRotinas = "closed" | "open" | "hidden";

const CHAVE = "joca.inicio.grupoRotinas";

function lerGuardado(): GrupoDasRotinas {
  try {
    const guardado = Storage.getItemSync(CHAVE);
    return guardado === "open" || guardado === "hidden" ? guardado : "closed";
  } catch {
    return "closed";
  }
}

const grupoDasRotinasAtom = Atom.make<GrupoDasRotinas>(lerGuardado()).pipe(
  Atom.keepAlive,
  Atom.withLabel("joca:inicio:grupo-das-rotinas"),
);

export const useGrupoDasRotinas = () => useAtomValue(grupoDasRotinasAtom);

/** Closed until opened. Hidden for good only from the list's menu, which brings it back. */
export function mudarGrupoDasRotinas(estado: GrupoDasRotinas) {
  appAtomRegistry.set(grupoDasRotinasAtom, estado);
  try {
    Storage.setItemSync(CHAVE, estado);
  } catch (error) {
    // The choice still holds for this session; only the memory of it is lost.
    console.warn("[joca] could not save the routines group", error);
  }
}
