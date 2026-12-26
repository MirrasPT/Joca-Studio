// JOCA: VOZ-LIVE — onde a conversa do telemóvel é escrita: no computador ligado. Vale a escolha
// de Definições → Voz; sem escolha, o computador do chat. Nunca o reconhecimento do telemóvel.
import { SemComputador } from "@t3tools/client-runtime/joca/conversa-voz/ouvido";
import {
  detectEnvironmentTurn,
  prepareEnvironmentTurn,
  transcribeCloudPcm,
  transcribeEnvironmentPcm,
} from "@t3tools/client-runtime/voice-input";
import {
  DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS,
  type EnvironmentId,
  type SpeechTranscriptionOptions,
  type VoiceTranscriptionDestination,
} from "@t3tools/contracts";

import {
  cloudVoiceConnectionAtom,
  runSpeech,
  voiceConnectionAtom,
  voiceGrantAtom,
} from "../../features/voice-input/voiceDestination";
import { appAtomRegistry } from "../../state/atom-registry";

// O agente recebe a frase como foi dita: sem tradução, sem limpeza e sem tirar muletas.
const OPCOES: SpeechTranscriptionOptions = {
  ...DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS,
  speechRemoveFillerWords: false,
};

type Nuvem = Extract<VoiceTranscriptionDestination, { kind: "cloud" }>;

/** Onde o som desta conversa é escrito; `atom` diz se essa máquina está ligada. */
export function destinoDaConversa(
  escolha: VoiceTranscriptionDestination | null,
  chat: EnvironmentId,
) {
  const nuvem: Nuvem | undefined = escolha?.kind === "cloud" ? escolha : undefined;
  const environmentId = escolha?.environmentId ?? chat;
  return {
    environmentId,
    nuvem,
    atom: (nuvem ? cloudVoiceConnectionAtom : voiceConnectionAtom)(environmentId),
  };
}

/** As portas do ouvido partilhado, para o computador que escreve este chat. */
export function criarPortasDeTranscricao(chat: EnvironmentId) {
  const agora = () => {
    const escolha = appAtomRegistry.get(voiceGrantAtom);
    const destino = destinoDaConversa(escolha?.destination ?? null, chat);
    const ligacao = appAtomRegistry.get(destino.atom);
    if (!ligacao) throw new SemComputador();
    // Mudar a escolha a meio não deixa sair o som que já ia para a anterior.
    const consentido = () =>
      appAtomRegistry.get(voiceGrantAtom) === escolha &&
      appAtomRegistry.get(destino.atom) === ligacao;
    return { ligacao, nuvem: destino.nuvem, consentido };
  };
  const nuvem = () =>
    destinoDaConversa(appAtomRegistry.get(voiceGrantAtom)?.destination ?? null, chat).nuvem;

  return {
    transcrever: async (s16le: Uint8Array, sinal?: AbortSignal) => {
      const { ligacao, nuvem, consentido } = agora();
      const pedido = nuvem
        ? // Passa pelo teto de gasto no servidor, como qualquer ditado.
          transcribeCloudPcm(
            ligacao,
            nuvem.provider,
            { s16le },
            OPCOES,
            consentido,
            nuvem.provider === "openrouter" ? nuvem.model : undefined,
          )
        : transcribeEnvironmentPcm(ligacao, { s16le }, OPCOES, consentido);
      return (await runSpeech(pedido, sinal, consentido)).text;
    },
    /** Um serviço pago é pedido uma vez por frase, e nunca sobre um som que pode não estar todo. */
    pago: () => nuvem() !== undefined,
    repetivel: () => nuvem() === undefined,
    detetar: (audio: Uint8Array) => {
      const escolha = appAtomRegistry.get(voiceGrantAtom);
      const destino = destinoDaConversa(escolha?.destination ?? null, chat);
      if (!appAtomRegistry.get(destino.atom)) return null;
      const { ligacao, consentido } = agora();
      return runSpeech(
        detectEnvironmentTurn(ligacao, audio, consentido),
        undefined,
        consentido,
      ).then((resultado) => resultado.probability ?? null);
    },
    /** Carrega o detetor de fim de frase na máquina que recebe o som. */
    prepararDetetor: async () => {
      const { ligacao, consentido } = agora();
      await runSpeech(prepareEnvironmentTurn(ligacao), undefined, consentido);
    },
  };
}
