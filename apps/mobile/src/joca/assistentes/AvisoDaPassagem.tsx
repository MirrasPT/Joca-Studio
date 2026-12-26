// Joca Studio — nas rotinas de um assistente que saiu ou chegou: dizê-lo, e um botão que as liga aqui.
import { useAtomValue } from "@effect/atom-react";
import { turnOnHere } from "@t3tools/client-runtime/state/joca-passar";
import type { AssistantId, EnvironmentId, JocaAssistantMove } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useEffect, useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { useRemoteConnectionStatus } from "../../state/use-remote-environment-registry";
import { comandosDePassar, lerPassagem, ligarAsRotinas, pararAsRotinas } from "./passar";

export function AvisoDaPassagem(props: {
  readonly environmentId: EnvironmentId;
  readonly assistantId: AssistantId;
}) {
  const gt = useGT();
  const { environmentId, assistantId } = props;
  const podeLigar = useAtomValue(comandosDePassar.routinesStart.permissionAtom(environmentId));
  const ligadas = useRemoteConnectionStatus().connectedEnvironments.filter(
    (maquina) => maquina.connectionState === "connected",
  );
  const [passagem, setPassagem] = useState<JocaAssistantMove | null>(null);
  const [ocupado, setOcupado] = useState(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the move from that machine when the list opens
  useEffect(() => {
    let atual = true;
    void lerPassagem(environmentId, assistantId).then((resultado) => {
      if (atual && resultado._tag === "Success") setPassagem(resultado.value.move);
    });
    return () => {
      atual = false;
    };
  }, [environmentId, assistantId]);

  if (passagem === null) return null;
  const outra = ligadas.find((maquina) => maquina.environmentId === passagem.environmentId);
  const aqui = ligadas.find((maquina) => maquina.environmentId === environmentId);

  const ligar = async () => {
    setOcupado(true);
    const resultado = await turnOnHere({
      stopThere:
        outra === undefined
          ? null
          : () =>
              pararAsRotinas(outra.environmentId, {
                assistantId,
                toMachine: aqui?.environmentLabel ?? passagem.machine,
                toEnvironmentId: environmentId,
              }),
      confirmAlone: () =>
        new Promise((resolve) => {
          void Dialog.confirm({
            title: gt`Turn on here?`,
            message:
              passagem.unreadable === true
                ? gt`It is not known which computer it moved to. If it is on there, the two computers may do the same work.`
                : gt`${{ machine: passagem.machine }} can't be reached. If it is on, the two computers may do the same work.`,
            confirmText: gt`Turn on here`,
            onConfirm: () => resolve(true),
            onCancel: () => resolve(false),
          });
        }),
      startHere: () => ligarAsRotinas(environmentId, assistantId),
    });
    setOcupado(false);
    if (resultado._tag === "Cancelled") return;
    if (resultado._tag === "Failed") {
      return Dialog.alert(
        gt`The routines weren't turned on`,
        resultado.at === "there"
          ? gt`They couldn't be stopped on ${{ machine: passagem.machine }}. ${{ reason: resultado.error }}`
          : resultado.error,
      );
    }
    setPassagem(null);
  };
  return (
    <View className="gap-2 bg-warning px-4 py-3">
      <Text className="text-sm font-t3-medium text-warning-foreground">
        {passagem.unreadable === true
          ? gt`Stopped here`
          : passagem.unconfirmed === true
            ? gt`We don't know if it arrived on ${{ machine: passagem.machine }}`
            : passagem.kind === "left"
              ? gt`Moved to ${{ machine: passagem.machine }}`
              : gt`Came from ${{ machine: passagem.machine }}`}
      </Text>
      <Text className="text-sm text-warning-foreground">
        {passagem.unreadable === true
          ? gt`The note that says where it moved can't be read, so it takes no messages and runs nothing here. Turn it on only if it is not working on another computer, then check its routines.`
          : passagem.unconfirmed === true
            ? gt`It stays stopped here, with no messages and no routines. Check on ${{ machine: passagem.machine }}: if it is not there, turn it on here.`
            : passagem.closed === true
              ? gt`It takes no messages and runs nothing here until you turn it on. Turn it on only if it is not working on the other computer.`
              : gt`Its routines and alarms are stopped here. The other computer may be running them: turn them on only if it is not.`}
      </Text>
      <Button
        size="compact"
        label={gt`Turn on here`}
        loading={ocupado}
        disabled={!podeLigar}
        onPress={() => void ligar()}
      />
    </View>
  );
}
