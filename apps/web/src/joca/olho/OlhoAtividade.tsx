// Joca Studio — U7: olho do Joca no lugar do ícone da linha ativa (a pensar ou a executar), só com o
// tema Joca. O `<joca-eye>` da voz redesenha o SVG a cada frame; este anima só `transform` em
// elementos HTML (compositor), parado fora do ecrã, com a janela escondida e com movimento reduzido.
import type { ReactNode } from "react";

import "./olho-atividade.css";

export function OlhoAtividade(props: {
  /** Ícone do T3: fica com os outros temas e guarda o lugar com o tema Joca. */
  readonly children: ReactNode;
  /** «lugar» na cópia do brilho (`ActivityShimmerOverlay`): um só olho por linha. */
  readonly modo: "animado" | "lugar" | undefined;
}) {
  if (props.modo === undefined) return props.children;
  return (
    <>
      <span data-joca-olho-t3="" className="contents">
        {props.children}
      </span>
      {props.modo === "animado" ? (
        <span data-joca-olho="" aria-hidden>
          <span data-joca-olho-pestanejar="">
            <svg viewBox="0 0 20 11" fill="none" stroke="currentColor" strokeWidth="1.5">
              <ellipse cx="10" cy="5.5" rx="9.25" ry="4.75" />
              <ellipse cx="10" cy="5.5" rx="4.75" ry="1.75" />
            </svg>
            <span data-joca-olho-pupila="" />
          </span>
        </span>
      ) : null}
    </>
  );
}
