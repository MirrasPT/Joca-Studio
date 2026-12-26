/** The memory on a page of its own: from Home, from a link, and from the chat's line that waits for a yes. */
import { type StaticScreenProps, useNavigation } from "@react-navigation/native";
import { EnvironmentId } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { SettingsScreen } from "../../features/settings/components/SettingsScreen";
import { textoFora } from "../assistente/abrir";
import { useAmbienteDoJocaCasa, useCasaDoJoca } from "../assistente/casa";
import { SeccaoMemoria } from "./SeccaoMemoria";

type Params = { readonly machine?: string; readonly memory?: string } | undefined;

export function JocaMemoriaRouteScreen({ route }: StaticScreenProps<Params>) {
  const gt = useGT();
  const messages = useMessages();
  const casa = useCasaDoJoca();
  const daCasa = useAmbienteDoJocaCasa();
  const navigation = useNavigation();
  const { machine, memory } = route.params ?? {};
  const ambiente = machine === undefined ? daCasa : EnvironmentId.make(machine);
  return (
    <SettingsScreen title={gt`Memory`}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        className="flex-1"
        contentContainerClassName="gap-6 px-5 pt-4 pb-10"
      >
        {ambiente === null ? (
          <Text className="text-sm text-foreground-muted">
            {casa.tipo === "fora"
              ? textoFora(casa.host, messages)
              : gt`The memory isn't available on this phone's servers yet.`}
          </Text>
        ) : (
          <>
            {/* No computador isto está em Definições → Assistentes; no telemóvel abre-se daqui. */}
            <View className="flex-row flex-wrap gap-2">
              <Button
                label={gt`Instructions and preferences`}
                onPress={() => navigation.navigate("JocaEscritorio")}
              />
              {/* JOCA: PROATIVIDADE */}
              <Button
                label={gt`Proactivity`}
                onPress={() => navigation.navigate("JocaProatividade")}
              />
            </View>
            <SeccaoMemoria
              key={`${ambiente}:${memory ?? ""}`}
              environmentId={ambiente}
              memoria={memory}
            />
          </>
        )}
      </ScrollView>
    </SettingsScreen>
  );
}
