// Joca Studio (M-V2): o olho nas fases do ditado, como no desktop (`apps/web/src/joca/olho/OlhoJoca.tsx`):
// recording/transcribing → listening (com o nível do microfone a gravar), preparing/post-processing →
// thinking, resto → idle. Sem `speaking`: o T3 não tem voz de resposta (TTS).
import type { VoiceInputPhase } from "@t3tools/client-runtime/voice-input";
import { useRef } from "react";
import { runOnJS, useAnimatedReaction, type SharedValue } from "react-native-reanimated";

import { JocaEye, type JocaEyeHandle } from "./JocaEye";
import type { EstadoOlho } from "./motorOlho";

function estadoDoOlho(fase: VoiceInputPhase): EstadoOlho {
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
  readonly fase: VoiceInputPhase;
  /** Níveis do microfone (`VoiceInputProvider`); o último é o atual. Só contam a gravar. */
  readonly audioLevels?: SharedValue<ReadonlyArray<number>>;
  /** Largura em px; o desktop usa 18. */
  readonly width?: number;
}) {
  const olho = useRef<JocaEyeHandle>(null);
  const gravar = props.fase === "recording";
  const niveis = props.audioLevels;
  const aplicarNivel = (nivel: number) => olho.current?.setLevel(nivel);

  // Cada amostra nova do microfone = um `setLevel()`; sem amostras, o olho respira sozinho.
  useAnimatedReaction(
    () => (gravar && niveis ? niveis.value : null),
    (atual, anterior) => {
      if (atual && atual !== anterior) runOnJS(aplicarNivel)(atual[atual.length - 1] ?? 0);
    },
    [gravar, niveis],
  );

  return <JocaEye ref={olho} state={estadoDoOlho(props.fase)} width={props.width ?? 18} />;
}
