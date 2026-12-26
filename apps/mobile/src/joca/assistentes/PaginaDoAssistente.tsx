import { type StaticScreenProps, useNavigation } from "@react-navigation/native";
import {
  type JocaFieldEdit,
  type JocaListedAssistant,
  readJocaField,
  writeJocaField,
} from "@t3tools/client-runtime/state/joca-assistentes";
import { part, plural, useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text, AppTextInput as TextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRow } from "../../components/ui/ListRow";
import { ListSection } from "../../components/ui/ListSection";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { SettingsScreen } from "../../features/settings/components/SettingsScreen";
import type { DraftComposerImageAttachment } from "../../lib/composerImages";
import { CalarAssistenteRow } from "../avisos/definicoes";
import { JocaStopEverything, JocaSuspendedBanner } from "../permissoes/Suspender";
import { useAbrirAssistente } from "./abrir";
import { ApagarAssistente } from "./ApagarAssistente";
import { AvisoDaPassagem } from "./AvisoDaPassagem";
import { CampoDaVoz, CampoDoModelo, useEscolherImagem } from "./campos";
import { mudarAssistente, mudarImagem, usePodeGerir, verificarImportacao } from "./dados";
import { enviarImagem } from "./enviarImagem";
import { TEXTO_DO_ESTADO, useEstadoDoAssistente } from "./estadoAoVivo";
import { ImagemDoAssistente } from "./ImagemDoAssistente";
import { MudouNoutroAparelho } from "./MudouNoutroAparelho";
import { NaoEstaCa } from "./NaoEstaCa";
import { NaoFicouGravado } from "./NaoFicouGravado";
import { type Parte, TITULO_DA_PARTE } from "./partes";
import { useAssistente, useGravar, useMotivo } from "./useAssistente";

/** An assistant's page: what it is here, and a row for each longer part. */
export function PaginaDoAssistenteRouteScreen({
  route,
}: StaticScreenProps<{ readonly environmentId: string; readonly assistantId: string }>) {
  const gt = useGT();
  const navigation = useNavigation();
  const { item, loading } = useAssistente(route.params);
  // Kept apart from the page: the assistant leaves the list before its folder is put away.
  const [aApagar, setAApagar] = useState<JocaListedAssistant | null>(null);
  return (
    <SettingsScreen title={item?.assistant.name ?? gt`Assistant`}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        className="flex-1"
        contentContainerClassName="gap-6 px-5 pt-4 pb-10"
      >
        {item === null ? (
          <NaoEstaCa loading={loading || aApagar !== null} />
        ) : (
          <Pagina item={item} onApagar={() => setAApagar(item)} />
        )}
      </ScrollView>
      {aApagar === null ? null : (
        <ApagarAssistente
          item={aApagar}
          onFechar={() => setAApagar(null)}
          onApagado={(pasta) => {
            navigation.goBack();
            Dialog.alert(
              gt`${{ name: aApagar.assistant.name }} was deleted`,
              `${gt`Its folder is kept on ${{ machine: aApagar.machine }}:`}\n${pasta}`,
            );
          }}
        />
      )}
    </SettingsScreen>
  );
}

function Pagina(props: { readonly item: JocaListedAssistant; readonly onApagar: () => void }) {
  const gt = useGT();
  const m = useMessages();
  const { item } = props;
  const { assistant, connected, environmentId, machine } = item;
  const estado = useEstadoDoAssistente(item);
  const motivo = useMotivo(item);
  const abrir = useAbrirAssistente();
  const { escolhido, aGravar, falha, gravar, ocupar, repetir, desistir } = useGravar(item);
  const bloqueado = motivo !== null || aGravar;

  return (
    <>
      <View className="flex-row items-center gap-4">
        <ImagemDoAssistente environmentId={environmentId} assistant={assistant} size={64} />
        <View className="min-w-0 flex-1 gap-0.5">
          <Text textRole="title" className="font-t3-bold text-foreground">
            {assistant.name}
          </Text>
          <Text textRole="footnote" className="text-foreground-muted">
            {`${m(TEXTO_DO_ESTADO[estado])} · ${machine}`}
          </Text>
        </View>
      </View>
      <Button
        label={gt`Open chat`}
        tone="primary"
        fullWidth
        disabled={estado === "preparing"}
        onPress={() => void abrir({ environmentId, assistant, connected })}
      />
      {motivo === null ? null : (
        <Text className="text-sm text-foreground-muted" accessibilityLiveRegion="polite">
          {motivo}
        </Text>
      )}
      <JocaSuspendedBanner environmentId={environmentId} />
      {connected ? (
        <AvisoDaPassagem
          key={`${assistant.moved?.kind}:${assistant.moved?.unconfirmed === true}`}
          environmentId={environmentId}
          assistantId={assistant.id}
        />
      ) : null}
      <OQueVeioDeAntes item={item} />

      <View className="gap-4">
        <Text textRole="footnote" className="px-2 font-t3-medium text-foreground-muted">
          {gt`Image and name`}
        </Text>
        <CampoDoNome item={item} bloqueado={bloqueado} onAGravar={ocupar} />
        <CampoDaImagem item={item} bloqueado={bloqueado} onAGravar={ocupar} />
      </View>

      <ListSection>
        <LinhaDaParte item={item} parte="instructions" />
      </ListSection>

      <ListSection separated title={gt`Voice and model`}>
        <CampoDaVoz
          value={escolhido.voice}
          disabled={bloqueado}
          onChange={(voice) => void gravar({ voice })}
        />
        <CampoDoModelo
          environmentId={environmentId}
          value={escolhido.modelSelection}
          disabled={bloqueado}
          onChange={(modelSelection) => void gravar({ modelSelection })}
        />
        <LinhaDaParte item={item} parte="proactivity" />
        <CalarAssistenteRow assistantId={assistant.id} />
      </ListSection>
      <NaoFicouGravado
        falha={falha}
        ocupado={bloqueado}
        onRepetir={repetir}
        onDesistir={desistir}
      />

      <ListSection separated>
        <LinhaDaParte item={item} parte="permissions" />
        <LinhaDaParte item={item} parte="accounts" />
        <LinhaDaParte item={item} parte="routines" />
        <LinhaDaParte item={item} parte="spend" />
        <LinhaDaParte item={item} parte="memory" />
        <LinhaDaParte item={item} parte="skills" />
        <LinhaDaParte item={item} parte="done-alone" />
      </ListSection>

      {/* Already stopped: the banner at the top says it and resumes. */}
      {connected && !item.suspended ? <JocaStopEverything environmentId={environmentId} /> : null}

      <ListSection footer={gt`Its bots and routines stop. Its folder is kept, and you see where.`}>
        <ListActionRow
          label={gt`Delete this assistant`}
          tone="danger"
          disabled={motivo !== null}
          onPress={props.onApagar}
        />
      </ListSection>
    </>
  );
}

function LinhaDaParte(props: { readonly item: JocaListedAssistant; readonly parte: Parte }) {
  const m = useMessages();
  const navigation = useNavigation();
  const { assistant, environmentId } = props.item;
  return (
    <ListRow
      label={m(TITULO_DA_PARTE[props.parte])}
      onPress={() =>
        navigation.navigate("JocaAssistenteParte", {
          environmentId,
          assistantId: assistant.id,
          part: props.parte,
        })
      }
    />
  );
}

/** For the assistant from before there were several: what came along, or that something is missing. */
function OQueVeioDeAntes(props: { readonly item: JocaListedAssistant }) {
  const gt = useGT();
  const { connected, environmentId, imported } = props.item;
  const podeGerir = usePodeGerir(environmentId);
  const [aVerificar, setAVerificar] = useState(false);
  const [falha, setFalha] = useState<string | null>(null);
  if (imported === null) return null;
  const { checks, error, step } = imported;

  if (error === null) {
    return step !== "done" || checks === null ? null : (
      <Text className="text-sm text-foreground-muted">
        {gt`It brought your conversation, ${plural(
          { memories: checks.memories },
          {
            one: part`${{ memories: checks.memories }} memory`,
            other: part`${{ memories: checks.memories }} memories`,
          },
        )} and ${plural(
          { routines: checks.routines },
          {
            one: part`${{ routines: checks.routines }} routine`,
            other: part`${{ routines: checks.routines }} routines`,
          },
        )}.`}
      </Text>
    );
  }
  const verificar = async () => {
    setAVerificar(true);
    setFalha(null);
    const resultado = await verificarImportacao(environmentId);
    setAVerificar(false);
    if (resultado._tag === "Failure") setFalha(resultado.error);
  };
  return (
    <View className="gap-2">
      <Text accessibilityRole="alert" className="text-sm font-t3-medium text-foreground">
        {gt`Not everything from before came along. Nothing was deleted, and it keeps working.`}
      </Text>
      <Text className="text-xs text-foreground-muted">{falha ?? error}</Text>
      <Button
        label={gt`Check it again`}
        loading={aVerificar}
        disabled={!connected || !podeGerir}
        onPress={() => void verificar()}
      />
    </View>
  );
}

function CampoDoNome(props: {
  readonly item: JocaListedAssistant;
  readonly bloqueado: boolean;
  readonly onAGravar: (aGravar: boolean) => void;
}) {
  const gt = useGT();
  const { assistant, environmentId } = props.item;
  const [edicao, setEdicao] = useState<JocaFieldEdit | null>(null);
  const [aGravar, setAGravar] = useState(false);
  const [falha, setFalha] = useState<string | null>(null);
  // The name is saved without the spaces around it, so those never make a difference.
  const { edited, conflict } = readJocaField(
    edicao && { ...edicao, text: edicao.text.trim() },
    assistant.name,
  );
  const value = edicao?.text ?? assistant.name;
  const parado = conflict || props.bloqueado || value.trim() === "";

  const gravar = async () => {
    if (!edited || parado || aGravar) return;
    setAGravar(true);
    props.onAGravar(true);
    setFalha(null);
    const resultado = await mudarAssistente(environmentId, {
      assistantId: assistant.id,
      baseRevision: assistant.revision,
      patch: { name: value.trim() },
    });
    setAGravar(false);
    props.onAGravar(false);
    if (resultado._tag === "Failure") setFalha(resultado.error);
    else setEdicao(null);
  };

  return (
    <View className="gap-2">
      <TextInput
        accessibilityLabel={gt`Name`}
        autoComplete="off"
        maxLength={60}
        editable={!aGravar}
        value={value}
        returnKeyType="done"
        onChangeText={(texto) =>
          setEdicao((anterior) =>
            writeJocaField(
              anterior?.text.trim() === assistant.name ? null : anterior,
              assistant.name,
              texto,
            ),
          )
        }
        onSubmitEditing={() => void gravar()}
        className="min-h-12 rounded-[20px] bg-grouped-card px-4 py-3 text-base text-foreground"
      />
      {conflict ? (
        <MudouNoutroAparelho
          nova={assistant.name}
          onUsarNova={() => setEdicao(null)}
          onFicarComAMinha={() => setEdicao({ base: assistant.name, text: value })}
        />
      ) : null}
      {falha === null || !edited ? null : (
        <Text accessibilityRole="alert" className="text-sm text-danger-foreground">
          {gt`It wasn't saved: ${{ reason: falha }}`}
        </Text>
      )}
      {edited ? (
        <View className="flex-row flex-wrap gap-2">
          <Button
            label={gt`Discard`}
            disabled={aGravar}
            onPress={() => {
              setEdicao(null);
              setFalha(null);
            }}
          />
          <Button
            label={falha === null ? gt`Save` : gt`Try again`}
            tone="primary"
            loading={aGravar}
            disabled={parado}
            onPress={() => void gravar()}
          />
        </View>
      ) : null}
    </View>
  );
}

function CampoDaImagem(props: {
  readonly item: JocaListedAssistant;
  readonly bloqueado: boolean;
  readonly onAGravar: (aGravar: boolean) => void;
}) {
  const gt = useGT();
  const { assistant, environmentId } = props.item;
  const [aGravar, setAGravar] = useState(false);
  const [falhou, setFalhou] = useState<{
    readonly imagem: DraftComposerImageAttachment | null;
    readonly razao: string;
  } | null>(null);

  const gravar = async (imagem: DraftComposerImageAttachment | null) => {
    setAGravar(true);
    props.onAGravar(true);
    setFalhou(null);
    const enviada = imagem === null ? null : await enviarImagem(environmentId, imagem);
    const resultado =
      enviada?._tag === "Failure"
        ? enviada
        : await mudarImagem(environmentId, {
            assistantId: assistant.id,
            image: enviada?.value ?? null,
          });
    setAGravar(false);
    props.onAGravar(false);
    if (resultado._tag === "Failure") setFalhou({ imagem, razao: resultado.error });
  };
  const { aEscolher, escolher } = useEscolherImagem((imagem) => void gravar(imagem));
  const parado = props.bloqueado || aGravar || aEscolher;

  return (
    <View className="gap-2">
      <View className="flex-row flex-wrap items-center gap-2">
        <Button label={gt`Choose a photo or GIF`} disabled={parado} onPress={escolher} />
        {assistant.image === null ? null : (
          <Button
            label={gt`Remove`}
            tone="text"
            disabled={parado}
            onPress={() => void gravar(null)}
          />
        )}
        {aGravar ? <AppActivityIndicator /> : null}
      </View>
      {falhou === null ? null : (
        <>
          <Text accessibilityRole="alert" className="text-sm text-danger-foreground">
            {gt`The image wasn't saved: ${{ reason: falhou.razao }}`}
          </Text>
          <Button
            label={gt`Try again`}
            tone="primary"
            disabled={parado}
            onPress={() => void gravar(falhou.imagem)}
          />
        </>
      )}
    </View>
  );
}
