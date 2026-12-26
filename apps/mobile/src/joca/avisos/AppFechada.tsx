// Joca Studio (ROT): diz, sem rodeios, quando os avisos não chegam a este telemóvel, e deixa ligá-los.
import { useAtomValue } from "@effect/atom-react";
import { useGT } from "gt-react-native";
import { Linking, Platform, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { SettingsSection } from "../../features/settings/components/SettingsSection";
import { estadoDosAvisos } from "./logica";
import { usePedirAvisos } from "./permissao";
import { entregaFechadaAtom } from "./registoPush";

/**
 * `comoEsta` is what to say when nothing is in the way; without it, only problems show. `recuado`:
 * under the line of a settings group, which is inset from its cards.
 */
export function AppFechada({
  comoEsta,
  recuado,
}: {
  readonly comoEsta?: string;
  readonly recuado?: boolean;
}) {
  const gt = useGT();
  const { permissao, passo, pedir } = usePedirAvisos();
  const entrega = useAtomValue(entregaFechadaAtom);
  const estado = estadoDosAvisos({ android: Platform.OS === "android", permissao, entrega });
  const texto = {
    semPermissao: gt`Notices don't arrive on this phone: notifications are turned off for this app.`,
    semAparelho: gt`With the app closed, notices don't arrive on this phone.`,
    semConta: gt`With the app closed, notices don't arrive yet: the computer has no Firebase account. Ask the assistant on the computer to save one.`,
    aEspera:
      comoEsta === undefined
        ? undefined
        : gt`Still waiting for the computer to confirm that notices arrive with the app closed.`,
    chegam: comoEsta,
  }[estado];
  if (texto === undefined) return null;
  const recuo = recuado ? "px-2 " : "";
  return (
    <View className="gap-3">
      <Text className={`${recuo}text-sm text-foreground-muted`}>{texto}</Text>
      {passo !== "explicar" ? null : (
        <Text className={`${recuo}text-sm text-foreground`}>
          {gt`To allow them, open Settings, choose Notifications and turn them on.`}
        </Text>
      )}
      {estado !== "semPermissao" ? null : (
        <SettingsSection>
          {permissao === "porPedir" ? (
            <ListActionRow icon="bell.badge" label={gt`Turn on notices`} onPress={pedir} />
          ) : null}
          <ListActionRow
            icon="gearshape"
            label={gt`Open Settings`}
            onPress={() => void Linking.openSettings()}
          />
        </SettingsSection>
      )}
    </View>
  );
}
