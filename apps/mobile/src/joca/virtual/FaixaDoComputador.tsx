// Joca Studio — above the composer while the person holds the assistant's mouse and keyboard.
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Alert, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { correr } from "../avisos/rpc";
import { useComputadorDoChat } from "./computadorDoChat";
import { PRAZO_DO_ECRA_MS, virtualComandos } from "./dados";

export function FaixaDoComputador(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly maxWidth: number | undefined;
}) {
  const gt = useGT();
  const computador = useComputadorDoChat({
    environmentId: props.environmentId,
    threadId: props.threadId,
  });
  const [ocupado, setOcupado] = useState(false);
  if (!computador?.inControl) return null;
  const devolver = async () => {
    setOcupado(true);
    const resultado = await correr(
      virtualComandos.session,
      computador.environmentId,
      { assistantId: computador.screenId, action: "release" },
      PRAZO_DO_ECRA_MS,
    );
    setOcupado(false);
    computador.refresh();
    if (resultado._tag === "Failure") {
      Alert.alert(gt`Couldn't give the screen back`, resultado.error);
    }
  };
  return (
    <View className="w-full self-center px-3 pb-1" style={{ maxWidth: props.maxWidth }}>
      <View className="min-h-12 flex-row items-center gap-2 rounded-2xl bg-grouped-card pl-4 pr-1">
        <Text textRole="footnote" className="flex-1 text-foreground">
          {gt`You have the mouse and keyboard of ${{ name: computador.nome }}.`}
        </Text>
        <Button
          label={gt`Give back`}
          tone="text"
          disabled={!computador.podeOperar || ocupado}
          onPress={() => void devolver()}
        />
      </View>
    </View>
  );
}
