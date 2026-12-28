// Joca Studio — one screen opened on the phone: watch it, take the mouse and keyboard (a touch is
// a click), and give them back.
import {
  createJocaInputQueue,
  type JocaScreenEntry,
  jocaAddress,
  jocaScreenPoint,
} from "@t3tools/client-runtime/state/joca-virtual";
import type { EnvironmentId, JocaVirtualAction, JocaVirtualScreen } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { Image } from "expo-image";
import { useState } from "react";
import { Alert, type LayoutChangeEvent, Pressable, TextInput, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ListSection } from "../../components/ui/ListSection";
import { ListToggleRow } from "../../components/ui/ListToggleRow";
import { Sheet } from "../../components/ui/Sheet";
import { SheetScrollView } from "../../components/ui/SheetScrollView";
import { useEnvironmentQuery } from "../../state/query";
import { correr } from "../avisos/rpc";
import { virtualAtoms, virtualComandos } from "./dados";

interface EcraProps {
  readonly environmentId: EnvironmentId;
  readonly entry: JocaScreenEntry;
  readonly nome: string;
  readonly podeOperar: boolean;
  readonly ocupado: boolean;
  readonly onAssumir: () => void;
  readonly onDevolver: () => void;
  /** Offers to close the screen itself, while only watching it. */
  readonly onFecharEcra?: () => void;
}

export function EcraAberto(props: EcraProps & { readonly onFechar: () => void }) {
  return (
    <Sheet title={props.nome} onClose={props.onFechar} fullHeight>
      <SheetScrollView contentContainerClassName="gap-4 p-4">
        <CorpoDoEcra {...props} />
      </SheetScrollView>
    </Sheet>
  );
}

/** What a sheet shows of one open screen. */
export function CorpoDoEcra(props: EcraProps) {
  const gt = useGT();
  const { environmentId, entry } = props;
  const imagem = useEnvironmentQuery(
    entry.open
      ? virtualAtoms.openScreen({ environmentId, input: { assistantId: entry.screenId } })
      : null,
  );
  const [escrito, setEscrito] = useState("");
  const [esconder, setEsconder] = useState(false);
  const [endereco, setEndereco] = useState("");
  const falhou = gt`The screen didn't receive that`;
  const [enviar] = useState(() =>
    createJocaInputQueue(async (action) => {
      const resultado = await correr(virtualComandos.input, environmentId, {
        assistantId: entry.screenId,
        action,
      });
      if (resultado._tag === "Failure") Alert.alert(falhou, resultado.error);
    }),
  );
  const tecla = (keys: string) => enviar({ op: "key", keys });
  const rodar = (down: number) => enviar({ op: "scroll", x: 640, y: 400, down });
  const escrever = () => {
    if (!escrito) return;
    enviar({ op: "type", text: escrito });
    setEscrito("");
  };
  const ir = () => {
    const url = jocaAddress(endereco);
    if (url === null) return;
    enviar({ op: "navigate", url });
    setEndereco("");
  };
  const campo =
    "min-h-12 flex-1 rounded-xl bg-grouped-card px-4 text-base text-foreground border-continuous";

  return (
    <>
      <Text textRole="footnote" className="text-foreground-muted">
        {entry.inControl
          ? gt`You have the mouse and keyboard. The assistant waits until you give them back.`
          : gt`You are watching. Take the mouse and keyboard to sign in or to help.`}
      </Text>
      {imagem.data ? (
        <Superficie
          imagem={imagem.data}
          nome={props.nome}
          mandar={entry.inControl ? enviar : null}
        />
      ) : (
        <Text textRole="footnote" className="text-foreground-muted">
          {imagem.error ?? gt`Opening the screen…`}
        </Text>
      )}
      {entry.inControl ? (
        <>
          <Button
            label={gt`Give back to the assistant`}
            tone="primary"
            fullWidth
            disabled={!props.podeOperar || props.ocupado}
            onPress={props.onDevolver}
          />
          <View className="flex-row items-center gap-2">
            <TextInput
              className={campo}
              value={escrito}
              onChangeText={setEscrito}
              onSubmitEditing={escrever}
              accessibilityLabel={gt`Text to type on the screen`}
              placeholder={gt`Text to type`}
              secureTextEntry={esconder}
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="off"
              submitBehavior="submit"
            />
            <Button label={gt`Type it`} size="compact" disabled={!escrito} onPress={escrever} />
          </View>
          <ListSection>
            <ListToggleRow
              label={gt`Hide what I type`}
              value={esconder}
              onValueChange={setEsconder}
            />
          </ListSection>
          <View className="flex-row flex-wrap gap-2">
            <Button label="Enter" size="compact" tone="secondary" onPress={() => tecla("Return")} />
            <Button
              label={gt`Delete a letter`}
              size="compact"
              tone="secondary"
              onPress={() => tecla("BackSpace")}
            />
            <Button label="Tab" size="compact" tone="secondary" onPress={() => tecla("Tab")} />
            <Button
              label={gt`Scroll up`}
              size="compact"
              tone="secondary"
              onPress={() => rodar(-5)}
            />
            <Button
              label={gt`Scroll down`}
              size="compact"
              tone="secondary"
              onPress={() => rodar(5)}
            />
          </View>
          <View className="flex-row items-center gap-2">
            <TextInput
              className={campo}
              value={endereco}
              onChangeText={setEndereco}
              onSubmitEditing={ir}
              accessibilityLabel={gt`Address to open`}
              placeholder="example.com"
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
            />
            <Button
              label={gt`Open address`}
              size="compact"
              disabled={jocaAddress(endereco) === null}
              onPress={ir}
            />
          </View>
        </>
      ) : (
        <>
          <Button
            label={gt`Take mouse and keyboard`}
            tone="primary"
            fullWidth
            disabled={!props.podeOperar || props.ocupado}
            onPress={props.onAssumir}
          />
          {props.onFecharEcra ? (
            <Button
              label={gt`Close screen`}
              tone="text"
              disabled={!props.podeOperar || props.ocupado}
              onPress={props.onFecharEcra}
            />
          ) : null}
        </>
      )}
    </>
  );
}

/** The picture of the screen. With `mandar`, a touch clicks there and a long one right-clicks. */
function Superficie(props: {
  readonly imagem: JocaVirtualScreen;
  readonly nome: string;
  readonly mandar: ((action: JocaVirtualAction) => void) | null;
}) {
  const gt = useGT();
  const { imagem, mandar } = props;
  const [caixa, setCaixa] = useState({ width: 0, height: 0 });
  const medir = (event: LayoutChangeEvent) => setCaixa(event.nativeEvent.layout);
  const clicar = (at: { locationX: number; locationY: number }, button: "left" | "right") => {
    if (caixa.width === 0) return;
    const ponto = jocaScreenPoint({ x: at.locationX, y: at.locationY }, caixa, imagem);
    mandar?.({ op: "click", ...ponto, button });
  };
  return (
    <Pressable
      accessibilityRole="image"
      accessibilityLabel={gt`Screen of ${{ name: props.nome }}`}
      disabled={!mandar}
      onLayout={medir}
      onPress={(event) => clicar(event.nativeEvent, "left")}
      onLongPress={(event) => clicar(event.nativeEvent, "right")}
      className="w-full overflow-hidden rounded-xl bg-subtle-strong"
      style={{ aspectRatio: imagem.width / imagem.height || 1.6 }}
    >
      <Image
        source={{ uri: `data:image/jpeg;base64,${imagem.jpeg}` }}
        contentFit="contain"
        style={{ width: "100%", height: "100%" }}
        pointerEvents="none"
      />
    </Pressable>
  );
}
