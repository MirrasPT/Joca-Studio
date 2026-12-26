export interface ModuloFocoAudio {
  pedir(): boolean;
  largar(): void;
}

// O módulo nativo só existe no Android (`moduloFocoAudio.android.ts`). Fora dele não se importa o
// `expo`, para os testes do VoiceInputProvider continuarem a correr sem o ambiente do Metro.
export const moduloFocoAudio: ModuloFocoAudio | null = null;
