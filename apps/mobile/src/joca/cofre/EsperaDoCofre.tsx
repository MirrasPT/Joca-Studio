// Joca Studio — por cima da caixa de escrever: este chat está à espera da máquina do cofre. Lê os avisos do
// servidor do próprio chat, porque a casa do JOCA pode ser a máquina que está desligada.
import { vaultWaitOf } from "@t3tools/client-runtime/state/joca-cofre";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { decidirAviso, useAvisosDoJoca } from "../avisos/rpc";

export function EsperaDoCofre(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly maxWidth: number | undefined;
}) {
  const gt = useGT();
  const [aParar, setAParar] = useState(false);
  const { data } = useAvisosDoJoca(props.environmentId);
  const espera = vaultWaitOf(data?.notices, props.threadId);
  if (espera === null) return null;
  const parar = async () => {
    setAParar(true);
    const resultado = await decidirAviso(props.environmentId, {
      id: espera.id,
      seen: espera.seen,
      decision: "decline",
    });
    setAParar(false);
    if (resultado._tag === "Failure") Dialog.alert(resultado.error);
  };
  return (
    <View className="w-full self-center px-3 pt-1.5" style={{ maxWidth: props.maxWidth }}>
      <View
        accessibilityLiveRegion="polite"
        className="flex-row items-center gap-2 rounded-2xl bg-secondary py-2 pl-4"
      >
        <View className="min-w-0 flex-1">
          <Text className="text-sm text-foreground">
            {gt`Waiting for ${{ name: espera.machine }}`}
          </Text>
          <Text className="text-xs text-foreground-muted">
            {gt`The vault is there. Turn that machine on and open Joca Studio: this chat goes on by itself.`}
          </Text>
        </View>
        <Button
          label={gt`Stop waiting`}
          tone="text"
          size="compact"
          disabled={aParar}
          onPress={() => void parar()}
        />
      </View>
    </View>
  );
}
