import {
  type JocaFieldEdit,
  readJocaField,
  writeJocaField,
} from "@t3tools/client-runtime/state/joca-assistentes";
import type {
  AssistantId,
  EnvironmentId,
  JocaOfficeFile,
  JocaOfficeSnapshot,
} from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useEffect, useState } from "react";
import { View } from "react-native";

import { AppText as Text, AppTextInput as TextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { gravarEscritorio, lerEscritorio } from "../assistente/rpc";
import { MudouNoutroAparelho } from "../assistentes/MudouNoutroAparelho";
import type { Resultado } from "../avisos/rpc";

type Estado =
  | { readonly tipo: "aCarregar" }
  | { readonly tipo: "erro"; readonly erro: string }
  | { readonly tipo: "pronto"; readonly snapshot: JocaOfficeSnapshot };

const lido = (resultado: Resultado<JocaOfficeSnapshot>): Estado =>
  resultado._tag === "Success"
    ? { tipo: "pronto", snapshot: resultado.value }
    : { tipo: "erro", erro: resultado.error };

/** `desligada`: what was read and what is being written stay on screen; only saving waits. */
export function PainelEscritorio(props: {
  readonly environmentId: EnvironmentId;
  readonly assistantId?: AssistantId;
  readonly desligada?: boolean;
}) {
  const gt = useGT();
  const { environmentId, assistantId, desligada = false } = props;
  const [estado, setEstado] = useState<Estado>({ tipo: "aCarregar" });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the assistant's files from its machine when the panel opens and when the machine comes back
  useEffect(() => {
    if (desligada) return;
    let atual = true;
    void lerEscritorio(environmentId, assistantId).then((resultado) => {
      if (!atual) return;
      setEstado((anterior) =>
        resultado._tag === "Failure" && anterior.tipo === "pronto" ? anterior : lido(resultado),
      );
    });
    return () => {
      atual = false;
    };
  }, [environmentId, assistantId, desligada]);

  if (estado.tipo !== "pronto" && desligada) {
    return (
      <Text className="text-sm text-foreground-muted">
        {gt`It shows up here when the machine is on.`}
      </Text>
    );
  }
  if (estado.tipo === "aCarregar") {
    return <Text className="text-sm text-foreground-muted">{gt`Loading…`}</Text>;
  }
  if (estado.tipo === "erro") {
    return (
      <View className="gap-2">
        <Text className="text-sm text-danger-foreground" accessibilityRole="alert">
          {`${gt`Couldn't read the instructions`}: ${estado.erro}`}
        </Text>
        <Button
          label={gt`Try again`}
          onPress={() => {
            setEstado({ tipo: "aCarregar" });
            void lerEscritorio(environmentId, assistantId).then((resultado) =>
              setEstado(lido(resultado)),
            );
          }}
        />
      </View>
    );
  }

  const { snapshot } = estado;
  return (
    <View className="gap-6">
      <Text className="text-sm text-foreground-muted">
        {gt`It reads these files at the start of each conversation and again after you change them. They never reach your project chats.`}
      </Text>
      {snapshot.files.map((file) => (
        <Editor
          key={file.name}
          environmentId={environmentId}
          assistantId={assistantId}
          file={file}
          desligada={desligada}
          maxLength={snapshot.maxLength}
          onLido={(novo) => setEstado({ tipo: "pronto", snapshot: novo })}
        />
      ))}
      <View className="gap-0.5">
        <Text className="text-xs text-foreground-muted">{gt`Assistant's folder`}</Text>
        <Text selectable className="text-xs text-foreground">
          {snapshot.folder}
        </Text>
      </View>
    </View>
  );
}

function Editor(props: {
  readonly environmentId: EnvironmentId;
  readonly assistantId: AssistantId | undefined;
  readonly file: JocaOfficeFile;
  readonly desligada: boolean;
  readonly maxLength: number;
  readonly onLido: (snapshot: JocaOfficeSnapshot) => void;
}) {
  const gt = useGT();
  const { environmentId, assistantId, file } = props;
  const [edicao, setEdicao] = useState<JocaFieldEdit | null>(null);
  const [aGuardar, setAGuardar] = useState(false);
  const [guardado, setGuardado] = useState(false);
  const [falha, setFalha] = useState<string | null>(null);
  const { value, edited, conflict } = readJocaField(edicao, file.content);
  const titulo = file.name === "INSTRUCOES.md" ? gt`Instructions` : gt`Your preferences`;

  const guardar = async () => {
    if (edicao === null) return;
    setAGuardar(true);
    setFalha(null);
    // Another device may have saved since this was read: writing over it would lose its text.
    const antes = await lerEscritorio(environmentId, assistantId);
    if (antes._tag === "Success") {
      const agora = antes.value.files.find(({ name }) => name === file.name)?.content;
      if (agora !== undefined && agora !== file.content) {
        setAGuardar(false);
        props.onLido(antes.value);
        return;
      }
    }
    const resultado =
      antes._tag === "Failure"
        ? antes
        : await gravarEscritorio(
            environmentId,
            { name: file.name, content: edicao.text },
            assistantId,
          );
    setAGuardar(false);
    if (resultado._tag === "Failure") {
      setFalha(resultado.error);
      return;
    }
    setEdicao(null);
    setGuardado(true);
    props.onLido(resultado.value);
  };

  return (
    <View className="gap-2">
      <View className="flex-row flex-wrap items-baseline justify-between gap-2">
        <Text className="text-sm font-t3-medium text-foreground">{titulo}</Text>
        <Text className="text-xs text-foreground-muted">{file.name}</Text>
      </View>
      <TextInput
        multiline
        editable={!aGuardar}
        accessibilityLabel={titulo}
        maxLength={props.maxLength}
        value={value}
        onChangeText={(texto) => {
          setGuardado(false);
          setEdicao((anterior) => writeJocaField(anterior, file.content, texto));
        }}
        className="min-h-48 rounded-[20px] bg-grouped-card p-4 text-base text-foreground"
        style={{ textAlignVertical: "top" }}
      />
      {conflict ? (
        <MudouNoutroAparelho
          nova={file.content}
          onUsarNova={() => setEdicao(null)}
          onFicarComAMinha={() => setEdicao({ base: file.content, text: value })}
        />
      ) : null}
      {file.blockedLines === 0 ? null : (
        <Text className="text-xs text-warning-foreground">
          {gt`Lines it doesn't see, because they look like a secret or a hidden order: ${{ count: file.blockedLines }}`}
        </Text>
      )}
      {falha === null ? null : (
        <Text className="text-sm text-danger-foreground" accessibilityRole="alert">
          {gt`It wasn't saved, and your text is still here: ${{ reason: falha }}`}
        </Text>
      )}
      <Text className="text-xs text-foreground-muted" accessibilityLiveRegion="polite">
        {edited && props.desligada
          ? gt`That machine is off. You can save when it is back.`
          : guardado
            ? gt`Saved. It applies from the next message on.`
            : gt`${{ used: value.length }} of ${{ limit: props.maxLength }} characters`}
      </Text>
      {edited ? (
        <View className="flex-row flex-wrap justify-end gap-2">
          <Button
            label={gt`Discard`}
            disabled={aGuardar}
            onPress={() => {
              setEdicao(null);
              setFalha(null);
            }}
          />
          <Button
            label={falha === null ? gt`Save` : gt`Try again`}
            tone="primary"
            loading={aGuardar}
            disabled={conflict || props.desligada}
            onPress={() => void guardar()}
          />
        </View>
      ) : null}
    </View>
  );
}
