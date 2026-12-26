// Joca Studio — JOCA-OLHO: o gabinete em pílulas (aberto). Cada pílula abre o fio do trabalhador na principal.
import type { JocaWorker } from "@t3tools/contracts";
import { useMessages } from "gt-react";

import { rotuloDoTrabalhador } from "../atividade/logica";
import type { EstadoDoSatelite } from "./logica";

export function Pilulas(props: {
  readonly pilulas: ReadonlyArray<{
    readonly worker: JocaWorker;
    readonly estado: EstadoDoSatelite;
  }>;
  readonly onAbrir: (worker: JocaWorker) => void;
}) {
  const messages = useMessages();
  if (props.pilulas.length === 0) return null;
  return (
    <div data-chips="">
      {props.pilulas.map(({ worker, estado }) => (
        <button
          key={`${worker.environmentId ?? ""}:${worker.threadId}`}
          type="button"
          data-chip=""
          data-joca-regiao=""
          aria-label={`${worker.title} · ${rotuloDoTrabalhador(worker.state, messages)}`}
          data-joca-sem-traducao="atributos"
          onClick={() => props.onAbrir(worker)}
        >
          <i data-estado={estado} aria-hidden />
          <span data-joca-sem-traducao="">{worker.title}</span>
        </button>
      ))}
    </div>
  );
}
