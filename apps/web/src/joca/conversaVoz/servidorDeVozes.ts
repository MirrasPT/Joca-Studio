// JOCA: VOZ-LIVE — the environment's local voices, as `vozDoComputador` asks for them.
import {
  downloadSpeechSynthesisModel,
  getSpeechSynthesisModels,
} from "@t3tools/client-runtime/voice-input";

import { runEnvironmentSpeech } from "../../speech/runEnvironmentSpeech";
import { readPreparedConnection } from "../../state/session";
import type { ServidorDeVozes } from "@t3tools/client-runtime/joca/conversa-voz/voz-do-computador";

export const servidorDeVozes: ServidorDeVozes = {
  catalogo: async (environmentId) => {
    const prepared = readPreparedConnection(environmentId);
    return prepared
      ? runEnvironmentSpeech(getSpeechSynthesisModels(prepared, "local"))
      : Promise.resolve(null);
  },
  descarregar: async (environmentId, modelo) => {
    const prepared = readPreparedConnection(environmentId);
    if (prepared) await runEnvironmentSpeech(downloadSpeechSynthesisModel(prepared, modelo));
  },
};
