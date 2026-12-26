// Joca Studio — entre repor uma cópia e reiniciar o computador: uma faixa simples no fundo de todos os ecrãs, com o
// que se passa e a maneira de desistir. O telemóvel não reinicia o computador.
import { useAtomValue } from "@effect/atom-react";
import { restoresWaiting } from "@t3tools/client-runtime/state/joca-cofre";
import type { EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Alert, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { connectedEnvironmentIdsAtom } from "../../state/presentation";
import { environmentServerConfigsAtom } from "../../state/server";
import { desistirDaReposicao, podeDesistirDaReposicao } from "../cofre/rpc";

export function FaixaDeReinicio() {
  const paradas = restoresWaiting(
    useAtomValue(environmentServerConfigsAtom),
    useAtomValue(connectedEnvironmentIdsAtom),
  );
  const { bottom } = useSafeAreaInsets();
  return paradas.length === 0 ? null : (
    <View
      className="gap-3 border-t border-border bg-card px-4 pt-3"
      style={{ paddingBottom: bottom + 12 }}
    >
      {paradas.map(({ environment, environmentId }) => (
        <Maquina key={environmentId} environmentId={environmentId} nome={environment.label} />
      ))}
    </View>
  );
}

function Maquina(props: { readonly environmentId: EnvironmentId; readonly nome: string }) {
  const gt = useGT();
  const pode = useAtomValue(podeDesistirDaReposicao(props.environmentId));
  const [aDesistir, setADesistir] = useState(false);
  const desistir = async () => {
    setADesistir(true);
    const resultado = await desistirDaReposicao(props.environmentId);
    setADesistir(false);
    if (resultado._tag === "Failure") {
      Alert.alert(gt`Couldn't give up the restore`, resultado.error);
    }
  };
  return (
    <View className="gap-2" accessibilityRole="alert">
      <Text className="font-t3-medium text-sm text-foreground">
        {gt`Restart the app on ${{ machine: props.nome }} to finish restoring the backup`}
      </Text>
      <Text className="text-sm text-foreground-muted">
        {gt`Until then it takes no new messages, chats or routines, because they would be lost.`}
      </Text>
      {pode ? (
        <Button
          label={gt`Give up this restore`}
          size="compact"
          disabled={aDesistir}
          onPress={() =>
            Dialog.confirm({
              title: gt`Give up this restore?`,
              message: gt`Nothing from the backup goes in, and everything stays as it was before. The backup is not deleted: you can restore it later.`,
              confirmText: gt`Give up this restore`,
              onConfirm: () => void desistir(),
            })
          }
        />
      ) : null}
    </View>
  );
}
