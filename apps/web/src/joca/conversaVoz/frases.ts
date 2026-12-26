// The voice conversation's words (shared with the phone), asked of the web's page translator too.
import {
  noChat as noChatPartilhado,
  textoDaFrase as textoDaFrasePartilhada,
} from "@t3tools/client-runtime/joca/conversa-voz/frases";
import type { Frase } from "@t3tools/shared/jocaConversa";
import type { useGT } from "gt-react";

// These are spoken, so the layer that translates the page never sees them: asked here instead.
import { textoDoEcra } from "../i18n/texto";

export const noChat = (gt: ReturnType<typeof useGT>): string => noChatPartilhado(gt, textoDoEcra);

export const textoDaFrase = (
  gt: ReturnType<typeof useGT>,
  frase: Frase,
  agora: Date,
  locale: string,
): string => textoDaFrasePartilhada(gt, frase, agora, locale, textoDoEcra);
