// JOCA: VOZ-LIVE — a voz da conversa no telemóvel, com as regras da web: a escolha de Ler em voz
// alta; com essa desligada, a Tiny Voca do computador em português, e a voz do sistema no resto.
import {
  vozDoComputador,
  type ServidorDeVozes,
} from "@t3tools/client-runtime/joca/conversa-voz/voz-do-computador";
import {
  downloadSpeechSynthesisModel,
  getSpeechSynthesisModels,
} from "@t3tools/client-runtime/voice-input";
import type { EnvironmentId, ReadAloudSettings } from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import * as Option from "effect/Option";

import { runSpeech } from "../../features/voice-input/voiceDestination";
import { appAtomRegistry } from "../../state/atom-registry";
import { environmentSession } from "../../state/session";

const ligacao = (environmentId: EnvironmentId) =>
  Option.getOrNull(
    appAtomRegistry.get(environmentSession.preparedConnectionValueAtom(environmentId)),
  );

export const servidorDeVozes: ServidorDeVozes = {
  catalogo: async (environmentId) => {
    const prepared = ligacao(environmentId);
    return prepared ? runSpeech(getSpeechSynthesisModels(prepared, "local")) : null;
  },
  descarregar: async (environmentId, modelo) => {
    const prepared = ligacao(environmentId);
    if (prepared) await runSpeech(downloadSpeechSynthesisModel(prepared, modelo));
  },
};

export async function definicoesDaVoz(input: {
  /** `aviso` são palavras da própria app, escritas na língua dela. */
  readonly para: "aviso" | "resposta";
  readonly environmentId: EnvironmentId;
  readonly locale: string;
  readonly settings: ReadAloudSettings;
  readonly aDescarregar: (bytes: number) => void;
  readonly aoFalhar: () => void;
}): Promise<ReadAloudSettings> {
  const { settings } = input;
  if (settings.provider !== "off")
    return { ...settings, environmentId: settings.environmentId ?? input.environmentId };
  const sistema = {
    ...settings,
    provider: "system" as const,
    voice: "",
    // A voz do sistema fica no lugar: um aviso em inglês é lido em inglês.
    language: input.para === "aviso" && !input.locale.startsWith("pt") ? input.locale : "pt-PT",
  };
  if (!input.locale.startsWith("pt") || input.locale === "pt-BR") return sistema;
  const local = await vozDoComputador(
    {
      environmentId: input.environmentId,
      voz: DEFAULT_CLIENT_SETTINGS.jocaLiveVoz,
      settings,
      aDescarregar: input.aDescarregar,
      aoFalhar: input.aoFalhar,
    },
    servidorDeVozes,
  ).catch((erro: unknown) => {
    console.warn("[joca:voz] the computer's voice is not available", erro);
    return null;
  });
  return local ?? sistema;
}
