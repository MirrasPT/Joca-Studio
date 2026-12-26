import { requireOptionalNativeModule } from "expo";

import type { ModuloEnvio } from "./moduloEnvio";

export type { ModuloEnvio };

export const moduloEnvio = requireOptionalNativeModule<ModuloEnvio>("JocaEnvioAudio");
