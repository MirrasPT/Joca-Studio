// JOCA: VOZ-LIVE — o microfone que a conversa abre e fecha. Entrega o som como o motor o quer e
// nunca fica ligado depois de se mandar desligar.
import { MicrofoneRecusado } from "@t3tools/client-runtime/joca/conversa-voz/conversa";

import type { MicrophoneEntry } from "../../lib/microphonePriority";
import { preferredMicrophoneInput } from "../../lib/microphonePriority";
import type { ModuloConversaAudio, MotivoDaParagem } from "./moduloConversaAudio";

export function criarMicrofone(portas: {
  readonly modulo: ModuloConversaAudio;
  /** Pede a permissão do sistema; false se a pessoa não a der. */
  readonly permissao: () => Promise<boolean>;
  /** A ordem de microfones que a pessoa escolheu nas definições. */
  readonly ordem: () => ReadonlyArray<MicrophoneEntry>;
  /** 16 kHz, um canal, de -1 a 1. */
  readonly receber: (pcm: Float32Array) => void;
  /** O sistema parou a escuta: chamada, outra app ou microfone perdido. */
  readonly parou: (motivo: MotivoDaParagem) => void;
}) {
  let vez = 0;
  let subscricoes: ReadonlyArray<{ remove: () => void }> = [];

  const largar = () => {
    for (const subscricao of subscricoes) subscricao.remove();
    subscricoes = [];
  };

  const desligar = () => {
    vez += 1;
    largar();
    void portas.modulo.parar().catch((erro: unknown) => {
      console.warn("[joca:voz] the microphone did not stop", erro);
    });
  };

  const escolhido = () => {
    try {
      return preferredMicrophoneInput(portas.modulo.entradas(), portas.ordem())?.uid ?? null;
    } catch (erro) {
      console.warn("[joca:voz] could not list the microphones", erro);
      return null;
    }
  };

  const ligar = async () => {
    desligar();
    const minha = vez;
    if (!(await portas.permissao())) throw new MicrofoneRecusado();
    if (minha !== vez) throw new Error("The voice conversation was stopped.");
    subscricoes = [
      portas.modulo.addListener("aoOuvir", ({ pcm }) => {
        if (minha !== vez) return;
        // Som que não chega é um microfone perdido: diz-se uma vez, em vez de rebentar a cada troço.
        if (!pcm) {
          console.warn("[joca:voz] the microphone handed over no sound");
          desligar();
          return portas.parou("microfone");
        }
        const amostras = new Int16Array(pcm, 0, pcm.byteLength >> 1);
        portas.receber(Float32Array.from(amostras, (amostra) => amostra / 32_768));
      }),
      portas.modulo.addListener("aoParar", ({ motivo }) => {
        if (minha !== vez) return;
        desligar();
        portas.parou(motivo);
      }),
    ];
    try {
      const aberto = await portas.modulo.iniciar(escolhido());
      if (minha !== vez) {
        // Desligado enquanto abria: o microfone que acabou de abrir fecha já.
        void portas.modulo.parar().catch(() => {});
        throw new Error("The voice conversation was stopped.");
      }
      return aberto;
    } catch (erro) {
      if (minha === vez) largar();
      throw erro;
    }
  };

  return { ligar, desligar };
}
