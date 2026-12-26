// Joca Studio — JOCA-OLHO: a tecla global para falar com o JOCA, fixa e documentada. Windows e Linux
// usam Ctrl+Alt+Espaço (Alt+Espaço abre o menu da janela no Windows; Ctrl+Alt+Espaço não está na
// lista da Microsoft); o Mac usa ⌥ Espaço (não está na lista da Apple). Verificado 2026-12-01.
// Regista-a o gestor comum (`../atalhos/`), que sabe se outro atalho da app já a tem.
import type { KeybindingShortcut } from "@t3tools/contracts";

import type { ouvirAtalho, pedirAtalho } from "../atalhos/atalhos.ts";
import { acelerador } from "../atalhos/teclas.ts";

const COMANDO = "joca.assistant.talk";

const combinacao = (platform: NodeJS.Platform): KeybindingShortcut => ({
  key: " ",
  altKey: true,
  ctrlKey: platform !== "darwin",
  metaKey: false,
  shiftKey: false,
  modKey: false,
});

export const aceleradorDoJoca = (platform: NodeJS.Platform): string =>
  acelerador(combinacao(platform));

export interface AtalhoDoJoca {
  readonly accelerator: string;
  readonly registered: boolean;
  /** Desregista a tecla, se a registou; chamar outra vez não faz nada. */
  readonly largar: () => void;
}

export function registarAtalho(input: {
  readonly platform: NodeJS.Platform;
  readonly pedir: typeof pedirAtalho;
  readonly ouvir: typeof ouvirAtalho;
  readonly aoCarregar: () => void;
}): AtalhoDoJoca {
  const { registered } = input.pedir(COMANDO, combinacao(input.platform));
  const deixarDeOuvir = input.ouvir(COMANDO, ({ phase }) => {
    if (phase === "down") input.aoCarregar();
  });
  let ligado = true;
  return {
    accelerator: aceleradorDoJoca(input.platform),
    registered,
    largar: () => {
      if (!ligado) return;
      ligado = false;
      deixarDeOuvir();
      input.pedir(COMANDO, null);
    },
  };
}
