// JOCA: VOZ-LIVE — this client's side of the ear shared with the phone: where the sound is
// written out and where the end of a sentence is judged.
import { criarOuvido, SemComputador } from "@t3tools/client-runtime/joca/conversa-voz/ouvido";
import {
  detectEnvironmentTurn,
  prepareEnvironmentTurn,
  transcribeCloudPcm,
  transcribeEnvironmentPcm,
} from "@t3tools/client-runtime/voice-input";
import type { EnvironmentId, ProjectId, SpeechTranscriptionOptions } from "@t3tools/contracts";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { resolveSpeechVocabulary } from "@t3tools/shared/speech";
import { useGT } from "gt-react";
import { useEffect, useRef, useState } from "react";

import { useStableCallback } from "~/hooks/useStableCallback";
import { toastManager } from "../../components/ui/toast";
import { getClientSettings, readEnvironmentSettings } from "../../hooks/useSettings";
import { readAppleSpeechLocales, resolveAppleSpeechLocale } from "../../speech/appleSpeech";
import { runEnvironmentSpeech } from "../../speech/runEnvironmentSpeech";
import { useVoiceTranscriptionDestination } from "../../speech/useEnvironmentSpeechInput";
import { bindAudioGrant } from "../../speech/voiceConsent";

export function useOuvidoDaConversa(input: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | null;
  readonly projectName: string | null;
}) {
  const gt = useGT();
  // The sound goes only where the person chose to have it transcribed.
  const destino = useVoiceTranscriptionDestination();
  const { prepared, grantId } = destino;
  const destinoAtual = useRef(destino);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hands the current destination to work that finishes after a render
  useEffect(() => {
    destinoAtual.current = destino;
  });
  const avisarSemDetetor = useStableCallback((erro: unknown) => {
    console.warn("[joca] the end-of-sentence detector is not available", erro);
    toastManager.add({
      type: "info",
      title: gt`Could not set up the end-of-sentence detector`,
      description: gt`Sentences close after a 1.6 s pause meanwhile.`,
    });
  });

  const opcoes = (): SpeechTranscriptionOptions => {
    const settings = getClientSettings();
    const { speechCustomWords, speechHints } = resolveSpeechVocabulary({
      personal: settings.speechCustomWords,
      project: resolveProjectSettings(readEnvironmentSettings(input.environmentId), input.projectId)
        .settings.speechProjectCustomWords,
      hints: [input.projectName ?? ""],
    });
    // The agent gets the sentence as said: no translation, no cleanup, no filler removal.
    return {
      speechLanguage: settings.speechLanguage,
      speechTranslateToEnglish: false,
      speechCustomWords,
      ...(speechHints.length > 0 ? { speechHints } : {}),
      speechRemoveFillerWords: false,
      speechSilenceFiltering: true,
    };
  };

  const transcreverUmaVez = async (s16le: Uint8Array, signal?: AbortSignal): Promise<string> => {
    const agora = destinoAtual.current;
    if (agora.grantId === null) throw new Error("There is nowhere to transcribe this.");
    const consentido = bindAudioGrant(agora.grantId);
    const appleSpeech = window.desktopBridge?.appleSpeech;
    if (agora.device && appleSpeech) {
      const { speechLanguage } = getClientSettings();
      const sistema = window.desktopBridge?.getPreferredSystemLanguages?.() ?? [];
      const preparado = await appleSpeech.prepare(
        resolveAppleSpeechLocale(readAppleSpeechLocales(), speechLanguage, sistema) ??
          navigator.language,
      );
      if (!preparado.ok || !consentido()) throw new Error("Apple Speech is not available.");
      const amostras = Float32Array.from(
        new Int16Array(s16le.buffer, s16le.byteOffset, s16le.byteLength / 2),
        (amostra) => amostra / 32_768,
      );
      const resultado = await appleSpeech.transcribe({
        locale: preparado.value,
        pcm: new Uint8Array(amostras.buffer),
      });
      if (!resultado.ok) throw new Error("Apple Speech could not transcribe.");
      return resultado.value;
    }
    if (agora.prepared === null) throw new SemComputador();
    const pedido = agora.cloudProvider
      ? // Goes through the spending cap on the server, like any dictation.
        transcribeCloudPcm(
          agora.prepared,
          agora.cloudProvider,
          { s16le },
          opcoes(),
          consentido,
          agora.cloudModel,
        )
      : transcribeEnvironmentPcm(agora.prepared, { s16le }, opcoes(), consentido);
    return (await runEnvironmentSpeech(pedido, signal ? { signal } : undefined)).text;
  };

  const umaVez = useStableCallback(transcreverUmaVez);
  /** A paid service is asked once per sentence, never about a sound that may not be all of it. */
  const pago = useStableCallback(
    () =>
      destinoAtual.current.cloudProvider !== undefined ||
      destinoAtual.current.cloudModel !== undefined,
  );
  const repetivel = useStableCallback(() => !destinoAtual.current.cloudProvider);
  const detetar = useStableCallback((audio: Uint8Array) => {
    if (prepared === null || grantId === null) return null;
    return runEnvironmentSpeech(
      detectEnvironmentTurn(prepared, audio, bindAudioGrant(grantId)),
    ).then((resultado) => resultado.probability ?? null);
  });
  const [ouvido] = useState(() => criarOuvido({ transcrever: umaVez, pago, repetivel, detetar }));

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- downloads and loads the detector on the machine that gets the audio
  useEffect(() => {
    ouvido.marcarDetetor(false);
    if (prepared === null || grantId === null) return;
    let largado = false;
    void runEnvironmentSpeech(prepareEnvironmentTurn(prepared)).then(
      () => {
        if (!largado) ouvido.marcarDetetor(true);
      },
      (erro: unknown) => {
        if (!largado) avisarSemDetetor(erro);
      },
    );
    return () => {
      largado = true;
    };
  }, [prepared, grantId, avisarSemDetetor, ouvido]);

  return ouvido;
}
