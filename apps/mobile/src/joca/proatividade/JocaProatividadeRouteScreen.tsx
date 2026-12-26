import { useAtomValue } from "@effect/atom-react";
import {
  type EnvironmentId,
  JOCA_PROACTIVITY_DEFAULT,
  type ServerSettingsPatch,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";

import { AppText as Text, AppTextInput as TextInput } from "../../components/ui/AppText";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { SettingsScreen } from "../../features/settings/components/SettingsScreen";
import { SettingsSection } from "../../features/settings/components/SettingsSection";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { textoFora } from "../assistente/abrir";
import { useAmbienteDoJocaCasa, useCasaDoJoca } from "../assistente/casa";
import { OpcoesDeProatividade } from "./OpcoesDeProatividade";

export function JocaProatividadeRouteScreen() {
  const gt = useGT();
  const messages = useMessages();
  const casa = useCasaDoJoca();
  const ambiente = useAmbienteDoJocaCasa();
  return (
    <SettingsScreen title={gt`When it may talk to you`}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        className="flex-1"
        contentContainerClassName="gap-6 px-5 pt-4 pb-10"
      >
        {ambiente === null ? (
          <Text className="text-sm text-foreground-muted">
            {casa.tipo === "fora"
              ? textoFora(casa.host, messages)
              : gt`The assistant isn't available on this phone's machines yet.`}
          </Text>
        ) : (
          <DaMaquina environmentId={ambiente} />
        )}
      </ScrollView>
    </SettingsScreen>
  );
}

function DaMaquina(props: { readonly environmentId: EnvironmentId }) {
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(props.environmentId));
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, {
    label: "joca proactivity update",
    reportFailure: true,
  });
  const pasta = settings?.jocaDefaultProjectsDir ?? null;
  const gravar = (patch: ServerSettingsPatch) =>
    void updateSettings({ environmentId: props.environmentId, input: { patch } });

  return (
    <>
      <OpcoesDeProatividade
        value={settings?.jocaProactivity ?? JOCA_PROACTIVITY_DEFAULT}
        onChange={(jocaProactivity) => gravar({ jocaProactivity })}
      />
      <PastaDosProjetos
        key={pasta ?? ""}
        guardada={pasta}
        guardar={(nova) => gravar({ jocaDefaultProjectsDir: nova })}
      />
    </>
  );
}

function PastaDosProjetos(props: {
  readonly guardada: string | null;
  readonly guardar: (pasta: string | null) => void;
}) {
  const gt = useGT();
  const [rascunho, setRascunho] = useState(props.guardada ?? "");
  const confirmar = () => {
    const limpo = rascunho.trim();
    const nova = limpo === "" ? null : limpo;
    if (nova !== props.guardada) props.guardar(nova);
  };
  return (
    <SettingsSection
      title={gt`Folder for the assistants' new projects`}
      footer={gt`Where an assistant creates a project when you ask for a new one. Empty: the folder that holds most of your projects.`}
    >
      <TextInput
        accessibilityLabel={gt`Folder for the assistants' new projects`}
        autoCapitalize="none"
        autoCorrect={false}
        placeholder={gt`Automatic`}
        value={rascunho}
        onChangeText={setRascunho}
        onEndEditing={confirmar}
        onSubmitEditing={confirmar}
        className="bg-grouped-card px-4 py-3 font-mono text-base text-foreground"
      />
    </SettingsSection>
  );
}
