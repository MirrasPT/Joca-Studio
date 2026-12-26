// JOCA: VOZ-LIVE — o estado da conversa em palavras, as mesmas da web. As que são só do telemóvel
// dizem porque parou de ouvir.
import { noChat, textoDaFrase } from "@t3tools/client-runtime/joca/conversa-voz/frases";
import type {
  FalhaDaConversa,
  RetratoDaConversa,
  SituacaoDaConversa,
} from "@t3tools/client-runtime/joca/conversa-voz/conversa";
import type { Frase } from "@t3tools/shared/jocaConversa";
import type { useGT } from "gt-react-native";

type GT = ReturnType<typeof useGT>;

/** Um aviso no cartão da conversa. */
export type AvisoDaConversa =
  | {
      readonly tipo:
        | FalhaDaConversa
        | "parar"
        | "guardar"
        | "permissao-do-microfone"
        | "sem-detetor";
    }
  | { readonly tipo: "a-descarregar-voz"; readonly megabytes: number }
  | { readonly tipo: "voz-nao-chegou" };

/** As frases que a voz diz, na língua da app: as mesmas da web. */
export function frasesDaVoz(gt: GT, locale: string) {
  return {
    frase: (frase: Frase) => textoDaFrase(gt, frase, new Date(), locale),
    noChat: () => noChat(gt),
    queriaDizer: (texto: string) => gt`No, I meant: ${{ said: texto }}`,
  };
}

export function estadoEmPalavras(
  gt: GT,
  situacao: SituacaoDaConversa,
  retrato: Pick<RetratoDaConversa, "ecoCancelado" | "erroDoMicrofone">,
): readonly [titulo: string, dica: string | null] {
  switch (situacao) {
    case "a-falar":
      return [
        gt`Speaking`,
        retrato.ecoCancelado ? gt`Talk or tap Stop to stop` : gt`Tap here to interrupt`,
      ];
    case "pergunta":
    case "permissao-ecra":
      return [gt`The chat needs you`, gt`Answer it in the chat`];
    case "permissao-voz":
      return [gt`The chat needs you`, gt`Say yes or no, or answer in the chat`];
    case "silenciado":
      return [gt`Microphone off`, gt`Turn the microphone on to talk`];
    case "desistiu":
      return [gt`The microphone stopped`, retrato.erroDoMicrofone];
    case "a-tentar":
      return [gt`The microphone stopped. Trying again…`, null];
    case "correcao":
      return [gt`Waiting for your correction`, null];
    case "a-ouvir-te":
      return [gt`Listening to you`, gt`I'll send it when you pause`];
    case "a-enviar":
      return [gt`Thinking`, gt`Got it, sending…`];
    case "a-trabalhar":
      return [gt`Working`, gt`Say “stop” to cancel`];
    case "a-pensar":
      return [gt`Thinking`, gt`Preparing the reply`];
    case "a-preparar":
      return [gt`Getting the microphone ready…`, null];
    case "a-ouvir":
      return [gt`Listening to you`, gt`Talk whenever you like`];
    case "interrompida":
      return [gt`Paused`, gt`A call or another app took the microphone.`];
    case "fora-do-ecra":
      return [gt`Paused`, gt`The app left the screen.`];
    case "sem-computador":
      return [gt`Paused`, gt`The computer is not connected. Turn it on to talk by voice.`];
  }
}

export function avisoEmPalavras(gt: GT, aviso: AvisoDaConversa): string {
  switch (aviso.tipo) {
    case "a-descarregar-voz":
      return `${gt`Downloading the Portuguese voice`}. ${gt`${{ megabytes: aviso.megabytes }} MB, only this once.`}`;
    case "voz-nao-chegou":
      return `${gt`Could not download the Portuguese voice`}. ${gt`The system voice reads meanwhile.`}`;
    case "transcrever":
      return gt`Could not write out what you said`;
    case "enviar":
      return gt`Could not send what you said`;
    case "ler":
      return gt`Could not read the reply aloud`;
    case "parar":
      return gt`Failed to interrupt the current turn.`;
    case "guardar":
      return gt`Could not keep what you said`;
    case "sem-detetor":
      return `${gt`Could not set up the end-of-sentence detector`}. ${gt`Sentences close after a 1.6 s pause meanwhile.`}`;
    case "permissao-do-microfone":
      return gt`Allow the microphone in the phone's settings to talk by voice.`;
  }
}
