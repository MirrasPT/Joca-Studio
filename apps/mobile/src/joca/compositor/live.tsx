// JOCA: VOZ-LIVE — o botão da caixa de mensagem que abre e fecha a conversa por voz.
import { useAtomValue } from "@effect/atom-react";
import type { JocaComposerActionProps } from "@t3tools/client-runtime/state/joca-compositor";
import { useGT } from "gt-react-native";

import { IconButton } from "../../components/ui/IconButton";
import { abrirConversaPorVoz, conversaAtivaAtom, fecharConversaPorVoz } from "../live/estado";
import { moduloConversaAudio } from "../live/moduloConversaAudio";
import type { JocaComposerPiece } from "./tipos";

function BotaoConversaPorVoz(props: JocaComposerActionProps) {
  const gt = useGT();
  const ativa = useAtomValue(conversaAtivaAtom);
  const aqui = ativa?.environmentId === props.environmentId && ativa.threadId === props.threadId;
  // Uma app instalada antes do módulo não sabe ouvir: sem botão, em vez de um que falha.
  if (moduloConversaAudio === null || props.answering) return null;
  return (
    <IconButton
      icon="waveform"
      accessibilityLabel={aqui ? gt`End voice conversation` : gt`Voice conversation (hands-free)`}
      selected={aqui}
      variant={aqui ? "tonal" : "standard"}
      disabled={props.disabled && !aqui}
      onPress={() => {
        if (aqui) fecharConversaPorVoz();
        else abrirConversaPorVoz({ environmentId: props.environmentId, threadId: props.threadId });
      }}
    />
  );
}

export const piece: JocaComposerPiece = { Action: BotaoConversaPorVoz };
