// JOCA: VOZ-LIVE — a voz da conversa. Cada frase toca à medida que o computador a faz, sem os
// controlos do ecrã bloqueado nem o som em segundo plano da leitura em voz alta, e sem mexer na
// sessão de áudio, que é da conversa enquanto ela dura.
import {
  appleSystemSpeechRate,
  createEnvironmentReadAloud,
  createReadAloudController,
  type SpeechPlayback,
} from "@t3tools/client-runtime/read-aloud";
import type { EnvironmentId, ReadAloudSettings } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { createAudioPlayer } from "expo-audio";
import * as Speech from "expo-speech";
import { getMessages } from "gt-react-native";
import { Platform } from "react-native";

import { deleteSpeech, downloadSpeech } from "../../features/read-aloud/playback";
import { runSpeech } from "../../features/voice-input/voiceDestination";
import { disposeAudioPlayer } from "../../lib/audioSession";
import { appAtomRegistry } from "../../state/atom-registry";
import { environmentSession } from "../../state/session";

/** Uma voz que não arranca, ou que para a meio sem o dizer, acaba em erro ao fim deste tempo. */
export const PARADA_DA_VOZ_MS = 15_000;

function criarVigia(falhar: () => void) {
  let relogio: ReturnType<typeof setTimeout> | null = null;
  const desarmar = () => {
    if (relogio !== null) clearTimeout(relogio);
    relogio = null;
  };
  const armar = (ms = PARADA_DA_VOZ_MS) => {
    desarmar();
    relogio = setTimeout(falhar, ms);
  };
  return { armar, desarmar };
}

async function vozDoSistema(
  texto: string,
  settings: ReadAloudSettings,
  sinal: AbortSignal,
): Promise<SpeechPlayback> {
  const vozes =
    settings.voice || Platform.OS === "android" ? await Speech.getAvailableVoicesAsync() : [];
  sinal.throwIfAborted();
  const voz = vozes.some((v) => v.identifier === settings.voice) ? settings.voice : "";
  const fim = Promise.withResolvers<void>();
  const vigia = criarVigia(() => fim.reject(new Error("The voice stopped before the end.")));
  fim.promise.then(vigia.desarmar, vigia.desarmar);
  let lido = 0;
  let geracao = 0;
  let comecada = false;
  return {
    play: async () => {
      vigia.armar(PARADA_DA_VOZ_MS + (texto.length - lido) * 100);
      if (comecada && Platform.OS === "ios") return Speech.resume();
      comecada = true;
      const atual = ++geracao;
      const inicio = lido;
      Speech.speak(texto.slice(inicio), {
        ...(voz ? { voice: voz } : {}),
        ...(settings.language !== "auto" ? { language: settings.language } : {}),
        rate: Platform.OS === "ios" ? appleSystemSpeechRate(settings.speed) : settings.speed,
        useApplicationAudioSession: true,
        onBoundary: (evento: { charIndex: number }) => {
          if (atual === geracao) lido = inicio + evento.charIndex;
        },
        onDone: () => {
          if (atual === geracao) fim.resolve();
        },
        onError: (erro) => {
          if (atual === geracao) fim.reject(erro);
        },
      });
    },
    pause: () => {
      vigia.desarmar();
      if (Platform.OS === "ios") void Speech.pause().catch(fim.reject);
      else {
        geracao += 1;
        void Speech.stop().catch(fim.reject);
      }
    },
    stop: () => {
      geracao += 1;
      void Speech.stop().catch(() => {});
      fim.resolve();
    },
    finished: fim.promise,
  };
}

const ambiente = createEnvironmentReadAloud({
  connection: (environmentId: EnvironmentId) =>
    Option.getOrNull(
      appAtomRegistry.get(environmentSession.preparedConnectionValueAtom(environmentId)),
    ),
  run: runSpeech,
});

async function vozDoAmbiente(
  texto: string,
  settings: ReadAloudSettings,
  sinal: AbortSignal,
  desde?: number,
): Promise<SpeechPlayback> {
  const fala = await ambiente.start(texto, settings, sinal, desde);
  const ritmo = fala.rate(settings.speed);
  // O AVPlayer só toca a 1x um som de duração desconhecida: a outra velocidade espera o ficheiro.
  const ficheiro =
    Platform.OS === "ios" && ritmo !== 1 ? await downloadSpeech(fala.url, sinal) : null;
  if (ficheiro && sinal.aborted) deleteSpeech(ficheiro);
  sinal.throwIfAborted();
  const leitor = createAudioPlayer(ficheiro?.uri ?? fala.url, { updateInterval: 500 });
  if (ritmo !== 1) leitor.setPlaybackRate(ritmo);
  const fim = Promise.withResolvers<void>();
  const vigia = criarVigia(() => fim.reject(new Error("The voice stopped before the end.")));
  fim.promise.then(vigia.desarmar, vigia.desarmar);
  let ouvido = 0;
  leitor.addListener("playbackStatusUpdate", (estado) => {
    if (estado.didJustFinish) fim.resolve();
    else if (estado.error) fim.reject(new Error("Could not play the generated speech."));
    else if (estado.playing && estado.currentTime !== ouvido) {
      ouvido = estado.currentTime;
      vigia.armar();
    }
  });
  return {
    play: async () => {
      vigia.armar();
      leitor.play();
    },
    pause: () => {
      vigia.desarmar();
      leitor.pause(false);
    },
    stop: () => {
      disposeAudioPlayer(leitor);
      if (ficheiro) deleteSpeech(ficheiro);
      fim.resolve();
    },
    finished: fim.promise,
  };
}

/** Carrega a voz no computador antes de haver o que dizer. */
export const aquecerVoz = ambiente.warm;

export const criarVozDaConversa = () =>
  createReadAloudController(
    (texto, settings, sinal, desde) =>
      settings.provider === "system"
        ? vozDoSistema(texto, settings, sinal)
        : vozDoAmbiente(texto, settings, sinal, desde),
    getMessages,
  );
