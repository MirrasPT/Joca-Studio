import { moduloFocoAudio, type ModuloFocoAudio } from "./moduloFocoAudio";

// VOZ-PAUSA: foco de áudio temporário enquanto se grava (módulo `modules/joca-foco-audio`, só Android).
// Sem módulo (iOS, APK antigo) não faz nada; uma falha nativa nunca trava a gravação.
export function criarFocoAudio(modulo: ModuloFocoAudio | null) {
  return {
    pedir(ativo: boolean): void {
      if (!ativo || !modulo) return;
      try {
        modulo.pedir();
      } catch (erro) {
        console.warn("[joca:voz] audio focus request failed", erro);
      }
    },
    largar(): void {
      if (!modulo) return;
      try {
        modulo.largar();
      } catch (erro) {
        console.warn("[joca:voz] audio focus release failed", erro);
      }
    },
  };
}

export const focoAudio = criarFocoAudio(moduloFocoAudio);
