import { useNavigation } from "@react-navigation/native";
import { useGT } from "gt-react-native";

import { ListRow } from "../../components/ui/ListRow";
import { SettingsSection } from "../../features/settings/components/SettingsSection";
import type { JocaSettingsRenderer } from "../definicoes/tipos";
import { useListaDosAssistentes } from "./dados";

/** The same assistants as the tab, for who looks for them in Settings. */
function Assistentes() {
  const gt = useGT();
  const navigation = useNavigation();
  const { assistants, severalMachines } = useListaDosAssistentes();
  return (
    <SettingsSection
      separated
      title={gt`Assistants`}
      footer={gt`Each one has its own chat, folder and memory.`}
    >
      {assistants.map(({ assistant, environmentId, machine }) => (
        <ListRow
          key={`${environmentId}:${assistant.id}`}
          label={assistant.name}
          description={severalMachines ? machine : undefined}
          onPress={() =>
            navigation.navigate("JocaAssistente", { environmentId, assistantId: assistant.id })
          }
        />
      ))}
      <ListRow
        icon="plus"
        label={gt`Create assistant`}
        onPress={() => navigation.navigate("JocaAssistenteNovo")}
      />
    </SettingsSection>
  );
}

export const renderSection: JocaSettingsRenderer | null = () => <Assistentes />;
