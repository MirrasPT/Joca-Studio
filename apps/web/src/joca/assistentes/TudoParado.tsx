import { JocaSuspendedBanner } from "../permissoes/Suspender";
import type { AssistenteNaLista } from "./lista";

/** One banner for each connected machine where everything is stopped. */
export function TudoParado(props: {
  readonly assistentes: ReadonlyArray<AssistenteNaLista>;
  readonly variasMaquinas: boolean;
}) {
  const paradas = new Map(
    props.assistentes.flatMap(({ environmentId, ligada, maquina, suspenso }) =>
      suspenso && ligada ? [[environmentId, maquina] as const] : [],
    ),
  );
  return [...paradas].map(([environmentId, maquina]) => (
    <JocaSuspendedBanner
      key={environmentId}
      environmentId={environmentId}
      machine={props.variasMaquinas ? maquina : null}
    />
  ));
}
