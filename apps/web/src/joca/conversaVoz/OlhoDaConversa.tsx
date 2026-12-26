// JOCA: VOZ-LIVE — the live box's JOCA eye, with a glow behind it. Who is talking shows in its
// colour (the person: foreground; JOCA: the accent) and in its motion (the eye dilates with the
// microphone, ripples with the reply's voice, orbits while thinking, closes when muted).
import { useEffect, useRef } from "react";

import "../olho/joca-eye.js";

export type EstadoDoOlho = "idle" | "listening" | "thinking" | "speaking" | "sleeping";

interface JocaEyeElement extends HTMLElement {
  setLevel(nivel: number): void;
}

const COR: Record<EstadoDoOlho, string> = {
  idle: "var(--foreground)",
  listening: "var(--foreground)",
  thinking: "var(--muted-foreground)",
  speaking: "var(--primary)",
  sleeping: "var(--muted-foreground)",
};

export function OlhoDaConversa(props: {
  readonly estado: EstadoDoOlho;
  /** The microphone's level while listening, the reply's while speaking; between 0 and 1. */
  readonly nivel: number;
}) {
  const olho = useRef<HTMLElement | null>(null);
  const brilho = useRef<HTMLDivElement | null>(null);
  const { estado, nivel } = props;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hands the level to the custom element and the glow, which animate outside React
  useEffect(() => {
    const ouve = estado === "listening" || estado === "speaking";
    if (ouve) (olho.current as JocaEyeElement | null)?.setLevel(nivel);
    // Reduced motion keeps the glow still; the eye calms its own motion.
    const parado = matchMedia("(prefers-reduced-motion: reduce)").matches;
    brilho.current?.style.setProperty("--nivel", String(ouve && !parado ? Math.min(1, nivel) : 0));
  }, [estado, nivel]);

  const cor = COR[estado];
  return (
    <div aria-hidden className="relative flex size-14 shrink-0 items-center justify-center">
      <div
        ref={brilho}
        className="absolute inset-0 rounded-full transition-[opacity,scale] duration-200 motion-reduce:transition-none"
        style={{
          background: `radial-gradient(closest-side, color-mix(in srgb, ${cor} 26%, transparent), transparent)`,
          opacity: "calc(0.35 + var(--nivel, 0) * 0.65)",
          scale: "calc(0.85 + var(--nivel, 0) * 0.3)",
        }}
      />
      <joca-eye ref={olho} state={estado} fala="ondas" style={{ width: "72%", color: cor }} />
    </div>
  );
}
