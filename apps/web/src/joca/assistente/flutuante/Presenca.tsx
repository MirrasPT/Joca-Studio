// Joca Studio — JOCA-OLHO: a presença do JOCA, o olho num halo com os trabalhadores em satélites. Clicar abre ou
// recolhe; arrastar move a janela (ponteiro + IPC: uma zona `-webkit-app-region: drag` engole o clique no
// Windows); clique direito ou a tecla Menu abrem o menu nativo.
import { useGT } from "gt-react";
import { type PointerEvent, useEffect, useRef } from "react";

import "../../olho/joca-eye.js";
import { foiClique } from "../chat";
import type { EstadoDoOlho, EstadoDoSatelite } from "./logica";

const LUGARES: Record<number, ReadonlyArray<string>> = {
  1: ["s2"],
  2: ["s1", "s3"],
};
const TRES = ["s1", "s2", "s3"] as const;

interface JocaEyeElement extends HTMLElement {
  setLevel(nivel: number): void;
}

export function Presenca(props: {
  readonly estado: EstadoDoOlho;
  readonly brilho: boolean;
  readonly satelites: ReadonlyArray<EstadoDoSatelite>;
  /** Nível do microfone entre 0 e 1, enquanto ouve. */
  readonly nivel: number;
  readonly onAlternar: () => void;
  readonly onMenu: () => void;
  readonly onArrastar: (phase: "start" | "move" | "end", dx: number, dy: number) => void;
}) {
  const gt = useGT();
  const olho = useRef<HTMLElement | null>(null);
  const inicio = useRef<{ readonly x: number; readonly y: number } | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- passes the native microphone level to the custom element
  useEffect(() => {
    const elemento = olho.current as JocaEyeElement | null;
    if (elemento && props.estado === "listening") elemento.setLevel(props.nivel);
  }, [props.estado, props.nivel]);

  const frase =
    props.estado === "listening"
      ? gt`The assistant is listening`
      : props.estado === "thinking"
        ? gt`The assistant is thinking`
        : props.estado === "look"
          ? gt`The assistant's workers are working`
          : props.estado === "done"
            ? gt`The assistant finished`
            : props.brilho
              ? gt`The assistant has something for you`
              : gt`The assistant is idle`;

  const largar = (event: PointerEvent<HTMLButtonElement>, podeAlternar: boolean) => {
    const origem = inicio.current;
    if (origem === null) return;
    inicio.current = null;
    const dx = event.screenX - origem.x;
    const dy = event.screenY - origem.y;
    props.onArrastar("end", dx, dy);
    if (podeAlternar && foiClique(dx, dy)) props.onAlternar();
  };

  return (
    <button
      type="button"
      data-joca-regiao=""
      data-brilho={props.brilho ? "" : undefined}
      data-presenca=""
      aria-label={frase}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        inicio.current = { x: event.screenX, y: event.screenY };
        props.onArrastar("start", 0, 0);
      }}
      onPointerMove={(event) => {
        const origem = inicio.current;
        if (origem !== null) {
          props.onArrastar("move", event.screenX - origem.x, event.screenY - origem.y);
        }
      }}
      onPointerUp={(event) => largar(event, true)}
      onPointerCancel={(event) => largar(event, false)}
      onClick={(event) => {
        // O ponteiro alterna ao largar; `detail` 0 é o teclado (Enter ou Espaço).
        if (event.detail === 0) props.onAlternar();
      }}
      onContextMenu={(event) => {
        event.preventDefault();
        props.onMenu();
      }}
      onKeyDown={(event) => {
        if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
          event.preventDefault();
          props.onMenu();
        }
      }}
    >
      <joca-eye ref={olho} state={props.estado} aria-hidden="true" />
      {props.satelites.map((estado, indice) => {
        // Um ponto fica ao centro do arco (como na maqueta); dois, nas pontas.
        const lugar = (LUGARES[props.satelites.length] ?? TRES)[indice] ?? "s1";
        return <i key={lugar} aria-hidden data-sat={lugar} data-estado={estado} />;
      })}
    </button>
  );
}
