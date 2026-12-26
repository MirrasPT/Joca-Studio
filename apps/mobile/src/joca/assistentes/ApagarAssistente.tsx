import type { JocaListedAssistant } from "@t3tools/client-runtime/state/joca-assistentes";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { ScrollView } from "react-native";

import { AppText as Text, AppTextInput as TextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { Sheet } from "../../components/ui/Sheet";
import { apagarAssistente } from "./dados";

/** The folder is always kept, so what cannot come back is said before the name is asked for. */
export function ApagarAssistente(props: {
  readonly item: JocaListedAssistant;
  readonly onFechar: () => void;
  readonly onApagado: (pasta: string) => void;
}) {
  const gt = useGT();
  const { assistant, environmentId, machine } = props.item;
  const [escrito, setEscrito] = useState("");
  const [aApagar, setAApagar] = useState(false);
  const [falha, setFalha] = useState<string | null>(null);
  const confere = escrito.trim() === assistant.name.trim();

  const apagar = async () => {
    if (!confere || aApagar) return;
    setAApagar(true);
    setFalha(null);
    const resultado = await apagarAssistente(environmentId, {
      assistantId: assistant.id,
      confirmName: escrito,
    });
    setAApagar(false);
    if (resultado._tag === "Failure") return setFalha(resultado.error);
    props.onApagado(resultado.value.keptFolder);
  };

  return (
    <Sheet
      title={gt`Delete ${{ name: assistant.name }}?`}
      dismissDisabled={aApagar}
      onClose={props.onFechar}
    >
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        contentContainerClassName="gap-4 px-5 pt-2 pb-8"
      >
        <Text className="text-base text-foreground">
          {gt`Its bots and routines stop for good, you lose what you allowed it to do, and its chats go to the archive. Its folder is kept on ${{ machine }}, with the instructions, the memory, the skills and the files. Its screen on the assistants' computer is erased too, with the sites it is signed in to.`}
        </Text>
        <Text className="text-sm font-t3-medium text-foreground">
          {gt`Write “${{ name: assistant.name }}” to confirm`}
        </Text>
        <TextInput
          accessibilityLabel={gt`Write “${{ name: assistant.name }}” to confirm`}
          autoComplete="off"
          autoCorrect={false}
          editable={!aApagar}
          value={escrito}
          onChangeText={setEscrito}
          className="min-h-12 rounded-[20px] bg-grouped-card px-4 py-3 text-base text-foreground"
        />
        {falha === null ? null : (
          <Text accessibilityRole="alert" className="text-sm text-danger-foreground">
            {gt`It wasn't deleted: ${{ reason: falha }}`}
          </Text>
        )}
        <Button
          label={falha === null ? gt`Delete and keep the folder` : gt`Try again`}
          tone="danger"
          fullWidth
          loading={aApagar}
          disabled={!confere}
          onPress={() => void apagar()}
        />
      </ScrollView>
    </Sheet>
  );
}
