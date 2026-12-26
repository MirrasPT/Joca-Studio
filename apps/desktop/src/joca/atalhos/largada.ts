// oxlint-disable effecttsgo/global-timers -- A leitura curta das teclas corre só enquanto a combinação está em baixo, fora de qualquer fibra.
// O sistema avisa quando o atalho se carrega, não quando se larga. Entre as duas coisas lê-se o
// estado das teclas; sem nada carregado não há leitura nenhuma.
import type { KeybindingShortcut } from "@t3tools/contracts";

import { loadWindowsForegroundApi } from "../../electron/WindowsForeground.ts";
import { loadMacKeyboard } from "../../window/MacKeyHold.ts";
import { teclasVirtuais } from "./teclas.ts";

const INTERVALO_MS = 15;
// HIToolbox/Events.h: os códigos de tecla do Mac, modificadores incluídos, cabem em 7 bits.
const ULTIMO_CODIGO_DO_MAC = 0x7f;

/** Chama `aoLargar` uma vez, quando alguma tecla da combinação sobe. Devolve como desistir. */
export type VigiaDaLargada = (shortcut: KeybindingShortcut, aoLargar: () => void) => () => void;

export function vigiar(emBaixo: () => boolean, aoLargar: () => void): () => void {
  const timer = setInterval(() => {
    let continua = false;
    try {
      continua = emBaixo();
    } catch {
      // Sem conseguir ler as teclas, acabar já é o único fim que não deixa um microfone ligado.
    }
    if (continua) return;
    clearInterval(timer);
    aoLargar();
  }, INTERVALO_MS);
  return () => clearInterval(timer);
}

/** `null`: neste sistema só se sabe quando se carrega. */
export async function criarVigia(platform: NodeJS.Platform): Promise<VigiaDaLargada | null> {
  if (platform === "win32") {
    const api = await loadWindowsForegroundApi();
    return (shortcut, aoLargar) => {
      const teclas = teclasVirtuais(shortcut) ?? [];
      return vigiar(() => teclas.every((opcoes) => opcoes.some(api.isKeyDown)), aoLargar);
    };
  }
  if (platform === "darwin") {
    const teclado = await loadMacKeyboard();
    return (_shortcut, aoLargar) => {
      const carregadas = Array.from({ length: ULTIMO_CODIGO_DO_MAC + 1 }, (_, code) => code).filter(
        teclado.isDown,
      );
      return vigiar(() => carregadas.length > 0 && carregadas.every(teclado.isDown), aoLargar);
    };
  }
  return null;
}
