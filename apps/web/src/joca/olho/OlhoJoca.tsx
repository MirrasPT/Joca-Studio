// Joca Studio — V2: olho `<joca-eye>` na voz. Fases do ditado → estados: recording/transcribing → listening
// (com o nível do microfone), preparing/post-processing → thinking, resto → idle.
// Sem `speaking`: o T3 não tem voz de resposta (TTS). `prefers-reduced-motion` tratado pelo componente.
import type { VoiceInputState } from "@t3tools/client-runtime/voice-input";
import { useEffect, useRef } from "react";

import "./joca-eye.js";

type EstadoOlho = "idle" | "listening" | "thinking";

interface JocaEyeElement extends HTMLElement {
  setLevel(nivel: number): void;
}

function estadoDoOlho(fase: VoiceInputState["phase"]): EstadoOlho {
  switch (fase) {
    case "recording":
    case "transcribing":
      return "listening";
    case "preparing":
    case "post-processing":
      return "thinking";
    default:
      return "idle";
  }
}

export function OlhoJoca(props: {
  readonly fase: VoiceInputState["phase"];
  /** Nível do microfone entre 0 e 1 (só conta a gravar). */
  readonly nivel?: number | undefined;
  /** Largura do olho (CSS); a altura segue o símbolo. Por omissão, a do ditado. */
  readonly largura?: string | undefined;
}) {
  const ref = useRef<HTMLElement | null>(null);
  const estado = estadoDoOlho(props.fase);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- passes the native microphone level to the custom element
  useEffect(() => {
    const olho = ref.current as JocaEyeElement | null;
    if (olho && estado === "listening" && props.nivel !== undefined) olho.setLevel(props.nivel);
  }, [estado, props.nivel]);

  return (
    <span aria-hidden className="inline-flex shrink-0 items-center">
      <joca-eye ref={ref} state={estado} style={{ width: props.largura ?? "18px" }} />
    </span>
  );
}

declare module "react" {
  namespace JSX {
    interface IntrinsicElements {
      "joca-eye": React.DetailedHTMLProps<React.HTMLAttributes<HTMLElement>, HTMLElement> & {
        state?: string;
        // JOCA: VOZ-LIVE
        fala?: string;
      };
    }
  }
}
