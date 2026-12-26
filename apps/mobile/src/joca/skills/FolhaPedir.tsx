import type { AssistantId, EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";

import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { ListInputRow } from "../../components/ui/ListInputRow";
import { ListSection } from "../../components/ui/ListSection";
import { Sheet } from "../../components/ui/Sheet";
import { SheetScrollView } from "../../components/ui/SheetScrollView";
import { pedirSkill } from "./rpc";

/** Asks an assistant to write a skill; it comes back to the list for the person to install. */
export function FolhaPedir(props: {
  readonly environmentId: EnvironmentId;
  readonly assistentes: ReadonlyArray<{ readonly id: AssistantId; readonly name: string }>;
  readonly onClose: () => void;
  readonly onPedida: (threadId: ThreadId) => void;
}) {
  const gt = useGT();
  const [escolhido, setEscolhido] = useState(props.assistentes[0]?.id);
  const [texto, setTexto] = useState("");
  const [aEnviar, setAEnviar] = useState(false);
  const [falha, setFalha] = useState<string | null>(null);
  const enviar = async () => {
    if (escolhido === undefined) return;
    setAEnviar(true);
    const resultado = await pedirSkill(props.environmentId, {
      assistantId: escolhido,
      request: texto.trim(),
    });
    setAEnviar(false);
    if (resultado._tag === "Failure") setFalha(resultado.error);
    else props.onPedida(resultado.value.threadId);
  };
  return (
    <Sheet
      title={gt`Have one written`}
      onClose={props.onClose}
      dismissDisabled={aEnviar}
      confirm={{
        label: gt({ context: "sends the request to an assistant" })`Ask`,
        loading: aEnviar,
        disabled: texto.trim() === "",
        onPress: () => void enviar(),
      }}
    >
      <SheetScrollView
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          paddingHorizontal: 20,
          paddingTop: 12,
          paddingBottom: 32,
          gap: 20,
        }}
      >
        <ListSection
          title={gt`What should it know how to do?`}
          problem={falha ?? undefined}
          footer={gt`When it is ready it shows up on this page, and only you can install it.`}
        >
          <ListInputRow
            accessibilityLabel={gt`What should it know how to do?`}
            value={texto}
            onChangeText={setTexto}
            placeholder={gt`Example: turn my meeting notes into a short summary with the next steps.`}
            multiline
            disabled={aEnviar}
          />
        </ListSection>
        {props.assistentes.length < 2 ? null : (
          <ListSection title={gt`Who writes it`} separated>
            {props.assistentes.map(({ id, name }) => (
              <ListChoiceRow
                key={id}
                label={name}
                selected={id === escolhido}
                onPress={() => setEscolhido(id)}
              />
            ))}
          </ListSection>
        )}
      </SheetScrollView>
    </Sheet>
  );
}
