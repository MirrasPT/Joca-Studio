import { useNavigation } from "@react-navigation/native";
import {
  type JocaMachine,
  jocaCreationMachine,
} from "@t3tools/client-runtime/state/joca-assistentes";
import {
  AssistantId,
  type EnvironmentId,
  type JocaAssistantVoice,
  type ModelSelection,
} from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text, AppTextInput as TextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { ListSection } from "../../components/ui/ListSection";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { SettingsScreen } from "../../features/settings/components/SettingsScreen";
import type { DraftComposerImageAttachment } from "../../lib/composerImages";
import { uuidv4 } from "../../lib/uuid";
import { useAbrirAssistente } from "./abrir";
import {
  CampoDaVoz,
  CampoDoModelo,
  EscolhaDeSkills,
  useEscolherImagem,
  useSkillsDaMaquina,
} from "./campos";
import { criarAssistente, useListaDosAssistentes, usePodeGerir } from "./dados";
import { enviarImagem } from "./enviarImagem";

const MAXIMO_DO_NOME = 60;
const MAXIMO_DAS_INSTRUCOES = 20_000;

/** Asks for a name and what it does; the rest comes chosen and waits under «More options». */
export function CriarAssistenteRouteScreen() {
  const gt = useGT();
  const { machines } = useListaDosAssistentes();
  const [escolhida, setEscolhida] = useState<JocaMachine | null>(null);
  const { machine: maquina, connected: ligada } = jocaCreationMachine(escolhida, machines);
  // Held from the first one on: losing the connection must not take the form down.
  if (maquina !== escolhida) setEscolhida(maquina);

  return (
    <SettingsScreen title={gt`Create assistant`}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        className="flex-1"
        contentContainerClassName="gap-5 px-5 pt-4 pb-10"
      >
        {maquina === null ? (
          <Text className="text-sm text-foreground-muted">
            {gt`No connected machine can hold an assistant right now.`}
          </Text>
        ) : (
          <Campos
            environmentId={maquina.environmentId}
            nomeDaMaquina={maquina.label}
            ligada={ligada}
            seletorDaMaquina={
              machines.every(
                (entrada) => entrada.environmentId === maquina.environmentId,
              ) ? null : (
                <ListSection title={gt`Machine it lives on`}>
                  {machines.map((entrada, i) => (
                    <ListChoiceRow
                      key={entrada.environmentId}
                      label={entrada.label}
                      separated={i > 0}
                      selected={entrada.environmentId === maquina.environmentId}
                      onPress={() => setEscolhida(entrada)}
                    />
                  ))}
                </ListSection>
              )
            }
          />
        )}
      </ScrollView>
    </SettingsScreen>
  );
}

function Campos(props: {
  readonly environmentId: EnvironmentId;
  readonly nomeDaMaquina: string;
  readonly ligada: boolean;
  readonly seletorDaMaquina: React.ReactNode;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const abrir = useAbrirAssistente();
  const { environmentId, ligada } = props;
  // One per machine, kept across retries: it answers a repeated request with the same assistant.
  const [pedidos] = useState(() => new Map<EnvironmentId, AssistantId>());
  const [name, setName] = useState("");
  const [instructions, setInstructions] = useState("");
  const [maisOpcoes, setMaisOpcoes] = useState(false);
  const [imagem, setImagem] = useState<DraftComposerImageAttachment | null>(null);
  const [voice, setVoice] = useState<JocaAssistantVoice | null>(null);
  const [porMaquina, setPorMaquina] = useState<{
    readonly environmentId: EnvironmentId;
    readonly modelSelection: ModelSelection | null;
    readonly skills: ReadonlySet<string>;
  }>({ environmentId, modelSelection: null, skills: new Set() });
  const [aCriar, setACriar] = useState(false);
  const [problema, setProblema] = useState<string | null>(null);
  const [falhou, setFalhou] = useState(false);
  const podeGerir = usePodeGerir(environmentId);
  const skills = useSkillsDaMaquina(environmentId);
  const { aEscolher, escolher } = useEscolherImagem(setImagem);
  // A model and a skill's folder only exist on the machine they were chosen for.
  const daMaquina =
    porMaquina.environmentId === environmentId
      ? porMaquina
      : { environmentId, modelSelection: null, skills: new Set<string>() };

  const criar = async () => {
    if (aCriar || !ligada || !podeGerir) return;
    if (name.trim() === "") return setProblema(gt`Give it a name.`);
    if (instructions.trim() === "") return setProblema(gt`Say what it does.`);
    setProblema(null);
    setFalhou(false);
    setACriar(true);
    const enviada = imagem === null ? null : await enviarImagem(environmentId, imagem);
    if (enviada?._tag === "Failure") {
      setACriar(false);
      setFalhou(true);
      setProblema(gt`The image wasn't sent: ${{ reason: enviada.error }}`);
      return;
    }
    const requestId = pedidos.get(environmentId) ?? AssistantId.make(uuidv4());
    pedidos.set(environmentId, requestId);
    const resultado = await criarAssistente(environmentId, {
      requestId,
      name: name.trim(),
      instructions,
      ...(enviada === null ? {} : { image: enviada.value }),
      ...(voice === null ? {} : { voice }),
      ...(daMaquina.modelSelection === null ? {} : { modelSelection: daMaquina.modelSelection }),
      ...(daMaquina.skills.size === 0 ? {} : { skillPaths: [...daMaquina.skills] }),
    });
    setACriar(false);
    if (resultado._tag === "Failure") {
      setFalhou(true);
      setProblema(gt`It wasn't created: ${{ reason: resultado.error }}`);
      return;
    }
    navigation.goBack();
    void abrir({ environmentId, assistant: resultado.value.assistant, connected: true });
  };

  return (
    <>
      <Text className="text-sm text-foreground-muted">
        {gt`It asks you for what it needs, when it needs it.`}
      </Text>
      <View className="gap-1.5">
        <Text className="text-sm font-t3-medium text-foreground">{gt`Name`}</Text>
        <TextInput
          accessibilityLabel={gt`Name`}
          autoFocus
          autoComplete="off"
          maxLength={MAXIMO_DO_NOME}
          editable={!aCriar}
          value={name}
          onChangeText={setName}
          className="min-h-12 rounded-[20px] bg-grouped-card px-4 py-3 text-base text-foreground"
        />
      </View>
      <View className="gap-1.5">
        <Text className="text-sm font-t3-medium text-foreground">{gt`What it does`}</Text>
        <TextInput
          multiline
          accessibilityLabel={gt`What it does`}
          maxLength={MAXIMO_DAS_INSTRUCOES}
          editable={!aCriar}
          value={instructions}
          onChangeText={setInstructions}
          placeholder={gt`Example: reads the news about my field every morning and tells me what matters.`}
          className="min-h-32 rounded-[20px] bg-grouped-card p-4 text-base text-foreground"
          style={{ textAlignVertical: "top" }}
        />
      </View>
      {maisOpcoes ? (
        <>
          <ListSection
            separated
            title={gt`More options`}
            {...(imagem === null
              ? { footer: gt`Without one, it shows the first letter of the name.` }
              : {})}
          >
            <ListActionRow
              label={gt`Choose a photo or GIF`}
              detail={imagem?.name}
              loading={aEscolher}
              disabled={aCriar}
              onPress={escolher}
            />
            {imagem === null ? null : (
              <ListActionRow label={gt`Remove`} disabled={aCriar} onPress={() => setImagem(null)} />
            )}
          </ListSection>
          <ListSection separated>
            <CampoDaVoz value={voice} onChange={setVoice} disabled={aCriar} />
            <CampoDoModelo
              environmentId={environmentId}
              value={daMaquina.modelSelection}
              onChange={(modelSelection) => setPorMaquina({ ...daMaquina, modelSelection })}
              disabled={aCriar || !ligada}
            />
          </ListSection>
          {props.seletorDaMaquina}
          {skills.length === 0 ? null : (
            <EscolhaDeSkills
              title={gt`Skills`}
              skills={skills}
              escolhidas={daMaquina.skills}
              disabled={aCriar || !ligada}
              onChange={(path, escolhida) => {
                const seguintes = new Set(daMaquina.skills);
                if (escolhida) seguintes.add(path);
                else seguintes.delete(path);
                setPorMaquina({ ...daMaquina, skills: seguintes });
              }}
            />
          )}
        </>
      ) : (
        <Button label={gt`More options`} tone="text" onPress={() => setMaisOpcoes(true)} />
      )}
      {ligada && podeGerir ? null : (
        <Text accessibilityLiveRegion="polite" className="text-sm text-foreground-muted">
          {ligada
            ? gt`This device can't create assistants on that machine.`
            : gt`The connection to ${{ machine: props.nomeDaMaquina }} is down. What you wrote stays here, and you can create it when it is back.`}
        </Text>
      )}
      {problema === null ? null : (
        <Text
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
          className="text-sm text-danger-foreground"
        >
          {problema}
        </Text>
      )}
      <Button
        label={falhou ? gt`Try again` : gt`Create assistant`}
        tone="primary"
        fullWidth
        loading={aCriar}
        disabled={!ligada || !podeGerir}
        onPress={() => void criar()}
      />
    </>
  );
}
