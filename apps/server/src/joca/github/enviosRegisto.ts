/**
 * What the pull request tools tell JOCA's GitHub after they send a branch. Registered in a module, so
 * those tools need no service of JOCA's in their layers.
 */
import type * as Effect from "effect/Effect";

export interface RamoEnviado {
  readonly folder: string;
  /** Left out, the folder's own branch. */
  readonly head: string | undefined;
}

export type AnotarEnvio = (ramo: RamoEnviado) => Effect.Effect<void>;

let anotar: AnotarEnvio | undefined;

export const definirAnotarEnvio = (novo: AnotarEnvio | undefined): void => {
  anotar = novo;
};

export const anotarEnvio = (): AnotarEnvio | undefined => anotar;
