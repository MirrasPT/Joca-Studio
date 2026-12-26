// The instructions of the assistant from before there were several, on the machine it lives on. Each
// other assistant's are on its own page.
import { useGT, useMessages } from "gt-react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { SettingsScreen } from "../../features/settings/components/SettingsScreen";
import { textoFora } from "../assistente/abrir";
import { useAmbienteDoJocaCasa, useCasaDoJoca } from "../assistente/casa";
import { PainelEscritorio } from "./PainelEscritorio";

export function JocaEscritorioRouteScreen() {
  const gt = useGT();
  const messages = useMessages();
  const casa = useCasaDoJoca();
  const ambiente = useAmbienteDoJocaCasa();

  return (
    <SettingsScreen title={gt`Assistant's instructions`}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        className="flex-1"
        contentContainerClassName="gap-4 px-5 pt-4 pb-10"
      >
        {ambiente === null ? (
          <Text className="text-sm text-foreground-muted">
            {casa.tipo === "fora"
              ? textoFora(casa.host, messages)
              : gt`The assistant isn't available on this phone's machines yet.`}
          </Text>
        ) : (
          <PainelEscritorio key={ambiente} environmentId={ambiente} />
        )}
      </ScrollView>
    </SettingsScreen>
  );
}
