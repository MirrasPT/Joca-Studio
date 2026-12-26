// Joca Studio — criar a frase de recuperação no telemóvel: 12 palavras, uma vez, e três para confirmar. Vivem
// só no estado desta folha e vão com ela.
import type { EnvironmentId, JocaRecoveryPhrase, JocaVaultStatus } from "@t3tools/contracts";
import { useGT, useLocale } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { ListInputRow } from "../../components/ui/ListInputRow";
import { ListSection } from "../../components/ui/ListSection";
import { Sheet } from "../../components/ui/Sheet";
import { SheetScrollView } from "../../components/ui/SheetScrollView";
import { comProva } from "./prova";
import { confirmarFrase, criarFrase } from "./rpc";

export function FolhaDaFrase(props: {
  readonly ambiente: EnvironmentId;
  readonly substitui: boolean;
  readonly onFechar: () => void;
  readonly onCriada: (status: JocaVaultStatus) => void;
}) {
  const gt = useGT();
  const language = useLocale().startsWith("pt") ? "pt" : "en";
  const [frase, setFrase] = useState<JocaRecoveryPhrase | null>(null);
  const [aConfirmar, setAConfirmar] = useState(false);
  const [escritas, setEscritas] = useState<ReadonlyArray<string>>(["", "", ""]);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  const seguir = async () => {
    if (frase !== null && !aConfirmar) return setAConfirmar(true);
    setOcupado(true);
    setErro(null);
    if (frase === null) {
      const resultado = await comProva(props.ambiente, "recovery", "", (proof) =>
        criarFrase(props.ambiente, { language, proof }),
      );
      if (resultado._tag === "Success") setFrase(resultado.value);
      else setErro(resultado.error);
    } else {
      const resultado = await confirmarFrase(props.ambiente, {
        requestId: frase.requestId,
        words: escritas,
      });
      if (resultado._tag === "Success") props.onCriada(resultado.value);
      else setErro(resultado.error);
    }
    setOcupado(false);
  };

  return (
    <Sheet
      title={gt`Recovery phrase`}
      fullHeight
      onClose={props.onFechar}
      dismissDisabled={ocupado}
      confirm={{
        label:
          frase === null
            ? gt`Show the words`
            : aConfirmar
              ? gt`Confirm phrase`
              : gt`I wrote them down`,
        loading: ocupado,
        disabled: aConfirmar && escritas.some((palavra) => palavra.trim() === ""),
        onPress: () => void seguir(),
      }}
    >
      <SheetScrollView
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 12, gap: 20 }}
      >
        <Text textRole="body" className="text-foreground">
          {frase === null
            ? gt`You will see 12 words, only once. Write them on paper and keep it away from the computer. We can’t show them again.`
            : aConfirmar
              ? gt`To be sure you kept them, type these three words.`
              : gt`Write the 12 words on paper, in this order.`}
        </Text>
        {frase === null && props.substitui ? (
          <Text textRole="body" className="text-foreground">
            {gt`Backups made from now on open only with the new phrase. Keep the old one for the backups you already have.`}
          </Text>
        ) : null}
        {frase !== null && !aConfirmar ? (
          <View className="flex-row flex-wrap gap-y-3">
            {frase.words.map((palavra, indice) => (
              // oxlint-disable-next-line react/no-array-index-key -- the position is the identity: a word may repeat
              <View key={indice} className="w-1/2 flex-row gap-2">
                <Text textRole="body" className="w-7 text-right text-foreground-muted">
                  {indice + 1}
                </Text>
                <Text textRole="body" className="font-t3-medium text-foreground">
                  {palavra}
                </Text>
              </View>
            ))}
          </View>
        ) : null}
        {frase !== null && aConfirmar ? (
          <ListSection separated>
            {frase.confirm.map((posicao, indice) => (
              <ListInputRow
                key={posicao}
                label={gt`Word ${{ number: posicao }}`}
                value={escritas[indice] ?? ""}
                keyboard="verbatim"
                disabled={ocupado}
                onChangeText={(valor) => {
                  setErro(null);
                  setEscritas((antes) => antes.map((x, i) => (i === indice ? valor : x)));
                }}
              />
            ))}
          </ListSection>
        ) : null}
        {erro === null ? null : (
          <Text textRole="body" className="text-danger-foreground" accessibilityRole="alert">
            {erro}
          </Text>
        )}
      </SheetScrollView>
    </Sheet>
  );
}
