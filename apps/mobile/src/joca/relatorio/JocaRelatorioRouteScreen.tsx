// Joca Studio (app de telemóvel): «Dizer que algo falhou». O mesmo relatório do computador; nada é
// enviado, guarda-se num ficheiro pela folha de partilha.
import {
  montarRelatorio,
  PARTES_DO_RELATORIO,
  type ParteDoRelatorio,
} from "@t3tools/client-runtime/joca/relatorio";
import Constants from "expo-constants";
import { File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import { useGT, useLocale, useMessages } from "gt-react-native";
import { useState } from "react";
import { Platform, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { SettingsScreen } from "../../features/settings/components/SettingsScreen";
import { SettingsSection } from "../../features/settings/components/SettingsSection";
import { SettingsSwitchRow } from "../../features/settings/components/SettingsSwitchRow";
import { tryCopyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { useServerConfigs } from "../../state/entities";

export function JocaRelatorioRouteScreen() {
  const gt = useGT();
  const lingua = useLocale();
  const messages = useMessages();
  const insets = useSafeAreaInsets();
  const computador = useServerConfigs().values().next().value ?? null;
  const [descricao, setDescricao] = useState("");
  const [partes, setPartes] = useState(() => new Set<ParteDoRelatorio>(PARTES_DO_RELATORIO));
  const [data] = useState(() => new Date().toISOString().slice(0, 10));
  const [copiado, setCopiado] = useState(false);
  const nomes: Record<ParteDoRelatorio, string> = {
    app: gt`About this app`,
    computador: gt`About your computer`,
    agentes: gt`Agents and their state`,
  };
  const texto = montarRelatorio(
    {
      descricao,
      app: {
        versao: Constants.expoConfig?.version ?? "0.0.0",
        onde: gt`phone app`,
        aparelho: `${Platform.OS} ${Platform.Version}`,
        lingua,
      },
      computador,
    },
    partes,
    data,
    messages,
  );
  const alternar = (parte: ParteDoRelatorio, incluir: boolean) => {
    setCopiado(false);
    setPartes((atuais) => {
      const seguintes = new Set(atuais);
      if (incluir) seguintes.add(parte);
      else seguintes.delete(parte);
      return seguintes;
    });
  };
  const copiar = async () => {
    if (await tryCopyTextWithHaptic(texto, { target: "problem report" })) setCopiado(true);
  };
  const guardar = async () => {
    try {
      const ficheiro = new File(Paths.cache, `joca-studio-report-${data}.txt`);
      await ficheiro.write(texto);
      await Sharing.shareAsync(ficheiro.uri, { mimeType: "text/plain" });
    } catch {
      Dialog.alert(gt`Could not save the file`, gt`Copy the report instead.`);
    }
  };

  return (
    <SettingsScreen title={gt`Report a problem`}>
      <ScreenScrollView
        contentInsetAdjustmentBehavior="automatic"
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        <Text className="px-2 text-sm leading-normal text-foreground-muted">
          {gt`Chat text, passwords and keys never go in. Nothing is sent: you save a file and give it to whoever helps you.`}
        </Text>
        <AppTextInput
          multiline
          accessibilityLabel={gt`What happened?`}
          placeholder={gt`What happened?`}
          value={descricao}
          onChangeText={(seguinte) => {
            setCopiado(false);
            setDescricao(seguinte);
          }}
          className="min-h-24"
        />
        <SettingsSection title={gt`What goes in`}>
          {PARTES_DO_RELATORIO.map((parte) => (
            <SettingsSwitchRow
              key={parte}
              icon="doc.text"
              label={nomes[parte]}
              value={partes.has(parte)}
              onValueChange={(incluir) => alternar(parte, incluir)}
            />
          ))}
        </SettingsSection>
        <View className="gap-2">
          <Text className="px-2 text-sm font-t3-medium text-foreground-muted">
            {gt`This is everything that goes in the file:`}
          </Text>
          <Text selectable className="px-2 font-mono text-xs text-foreground">
            {texto}
          </Text>
        </View>
        <SettingsSection title={gt`Actions`}>
          <ListActionRow
            icon="square.and.arrow.up"
            label={gt`Save to a file`}
            onPress={() => void guardar()}
          />
          <ListActionRow
            icon={copiado ? "checkmark" : "doc.on.doc"}
            label={copiado ? gt`Copied` : gt`Copy`}
            onPress={() => void copiar()}
          />
        </SettingsSection>
      </ScreenScrollView>
    </SettingsScreen>
  );
}
