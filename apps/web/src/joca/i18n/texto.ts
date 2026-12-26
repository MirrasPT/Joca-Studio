import { setPlainErrorText } from "@t3tools/client-runtime/errors";

import type { Tradutor } from "./dicionario";

let tradutor: Tradutor = () => null;

export const definirTextoDoEcra = (novo: Tradutor): void => {
  tradutor = novo;
};

/**
 * A text of the app as the screen shows it, for where the layer that translates the page cannot
 * do it: inside another sentence, and in what it never touches, such as notices.
 */
export const textoDoEcra = <T extends string | null | undefined>(texto: T): T | string =>
  texto == null ? texto : (tradutor(texto) ?? texto);

setPlainErrorText(textoDoEcra);
