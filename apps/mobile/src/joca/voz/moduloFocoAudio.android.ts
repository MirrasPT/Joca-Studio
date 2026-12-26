import { requireOptionalNativeModule } from "expo";

import type { ModuloFocoAudio } from "./moduloFocoAudio";

export type { ModuloFocoAudio };

export const moduloFocoAudio = requireOptionalNativeModule<ModuloFocoAudio>("JocaFocoAudio");
