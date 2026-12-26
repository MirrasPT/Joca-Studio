import { useAtomValue } from "@effect/atom-react";
import type {
  EnvironmentId,
  JocaAssistantVoice,
  ModelSelection,
  SpeechSynthesisCatalog,
} from "@t3tools/contracts";
import { scheduledTaskDefaultModel } from "@t3tools/client-runtime/scheduled-task-model";
import { resolveProviderSkillsForCwd } from "@t3tools/client-runtime/providerSkills";
import { getSpeechSynthesisModels } from "@t3tools/client-runtime/voice-input";
import { serveParaAssistentes } from "@t3tools/shared/jocaFornecedores";
import * as Option from "effect/Option";
import { Atom } from "effect/reactivity";
import * as Speech from "expo-speech";
import { part, plural, T, useGT } from "gt-react-native";
import { type ReactNode, useEffect, useState } from "react";
import { ScrollView } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { ListSection } from "../../components/ui/ListSection";
import { ListToggleRow } from "../../components/ui/ListToggleRow";
import { Sheet } from "../../components/ui/Sheet";
import { useReadAloudSettings } from "../../features/read-aloud/useReadAloudSettings";
import { CatalogPicker } from "../../features/settings/CatalogPicker";
import { runSpeech } from "../../features/voice-input/voiceDestination";
import type { DraftComposerImageAttachment } from "../../lib/composerImages";
import { buildModelOptions, groupByProvider } from "../../lib/modelOptions";
import { useEnvironmentServerConfig } from "../../state/entities";
import { usePreparedConnection } from "../../state/session";
import { AvisoDeLeitura, useSoOsDosAssistentes } from "../permissoes/AvisoDeLeitura";
import { aLerSkillsDaPasta } from "../skills/rpc";
import { escolherImagem } from "./enviarImagem";

function Folha(props: {
  readonly title: string;
  readonly onClose: () => void;
  readonly children: ReactNode;
}) {
  return (
    <Sheet title={props.title} onClose={props.onClose}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        contentContainerClassName="gap-3 px-5 pt-2 pb-8"
      >
        {props.children}
      </ScrollView>
    </Sheet>
  );
}

/** Null is the app's own choice, so an assistant follows it when it changes. */
export function CampoDoModelo(props: {
  readonly environmentId: EnvironmentId;
  readonly value: ModelSelection | null;
  readonly onChange: (value: ModelSelection | null) => void;
  readonly disabled?: boolean;
}) {
  const gt = useGT();
  const config = useEnvironmentServerConfig(props.environmentId);
  const [aberto, setAberto] = useState(false);
  const { value } = props;
  const opcoes = useSoOsDosAssistentes()(buildModelOptions(config, value, undefined, null));
  const escolhida = (selection: ModelSelection) =>
    value !== null && selection.instanceId === value.instanceId && selection.model === value.model;
  // The server takes the app's choice only from the providers an assistant can use.
  const emUso =
    value ??
    scheduledTaskDefaultModel(
      config && {
        ...config,
        providers: config.providers.filter(({ driver }) => serveParaAssistentes(driver)),
      },
      null,
    );
  const escolher = (novo: ModelSelection | null) => {
    setAberto(false);
    props.onChange(novo);
  };
  return (
    <>
      <ListActionRow
        label={gt`Model`}
        detail={
          value === null
            ? gt`The app's model`
            : (opcoes.find(({ selection }) => escolhida(selection))?.label ?? value.model)
        }
        disabled={props.disabled}
        onPress={() => setAberto(true)}
      />
      {/* With no model that serves, «The app's model» runs nothing here: say why. */}
      {emUso === null && config && config.providers.length > 0 ? (
        <Text className="px-4 pb-3 text-xs text-warning-foreground">
          {gt`No model on this computer works in assistants yet. Set up Claude, Codex, OpenCode or Antigravity.`}
        </Text>
      ) : (
        <AvisoDeLeitura
          provider={config?.providers.find((provider) => provider.instanceId === emUso?.instanceId)}
          className="px-4 pb-3 text-xs text-warning-foreground"
        />
      )}
      {aberto ? (
        <Folha title={gt`The assistant's model`} onClose={() => setAberto(false)}>
          <ListSection>
            <ListChoiceRow
              label={gt`The app's model`}
              selected={value === null}
              onPress={() => escolher(null)}
            />
          </ListSection>
          {groupByProvider(opcoes).map((grupo) => (
            <ListSection key={grupo.providerKey} title={grupo.providerLabel}>
              {grupo.models.map((modelo, i) => (
                <ListChoiceRow
                  key={modelo.key}
                  label={modelo.label}
                  {...(modelo.subtitle && !serveParaAssistentes(modelo.providerDriver)
                    ? { description: modelo.subtitle }
                    : {})}
                  separated={i > 0}
                  selected={escolhida(modelo.selection)}
                  disabled={modelo.isUnavailable === true}
                  onPress={() => escolher(modelo.selection)}
                />
              ))}
            </ListSection>
          ))}
        </Folha>
      ) : null}
    </>
  );
}

/** Null is the person's own voice. The others come from the speech provider set in Settings. */
export function CampoDaVoz(props: {
  readonly value: JocaAssistantVoice | null;
  readonly onChange: (value: JocaAssistantVoice | null) => void;
  readonly disabled?: boolean;
}) {
  const gt = useGT();
  const [aberto, setAberto] = useState(false);
  return (
    <>
      <ListActionRow
        label={gt`Voice`}
        detail={props.value === null ? gt`Your voice` : props.value.voice}
        disabled={props.disabled}
        onPress={() => setAberto(true)}
      />
      {aberto ? (
        <Folha title={gt`The assistant's voice`} onClose={() => setAberto(false)}>
          <Vozes
            value={props.value}
            onChange={(voz) => {
              setAberto(false);
              props.onChange(voz);
            }}
          />
        </Folha>
      ) : null}
    </>
  );
}

function Vozes(props: {
  readonly value: JocaAssistantVoice | null;
  readonly onChange: (value: JocaAssistantVoice | null) => void;
}) {
  const gt = useGT();
  const daPessoa = useReadAloudSettings();
  const servico =
    daPessoa.provider === "off" || daPessoa.provider === "system" ? null : daPessoa.provider;
  const ligacao = Option.getOrNull(
    usePreparedConnection(servico === null ? null : daPessoa.environmentId),
  );
  const [doTelemovel, setDoTelemovel] = useState<ReadonlyArray<Speech.Voice>>([]);
  const [catalogo, setCatalogo] = useState<SpeechSynthesisCatalog | null>(null);
  const [falhou, setFalhou] = useState(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the voices from the native speech engine, or from the machine that has them
  useEffect(() => {
    const corte = new AbortController();
    const falhar = () => {
      if (!corte.signal.aborted) setFalhou(true);
    };
    if (servico === null) {
      void Speech.getAvailableVoicesAsync().then((vozes) => {
        if (!corte.signal.aborted) setDoTelemovel(vozes);
      }, falhar);
    } else if (ligacao !== null) {
      void runSpeech(getSpeechSynthesisModels(ligacao, servico), corte.signal).then((lido) => {
        if (!corte.signal.aborted) setCatalogo(lido);
      }, falhar);
    }
    return () => corte.abort();
  }, [servico, ligacao]);

  const atual = props.value;
  const modelo = daPessoa.model || catalogo?.defaultModel || "";
  const doModelo = catalogo?.models.find((entrada) => entrada.id === modelo);
  const vozes =
    servico === null
      ? doTelemovel.map((voz) => ({ id: voz.identifier, name: voz.name }))
      : (doModelo?.voices ?? []).map((voz) => ({
          id: voz,
          name: doModelo?.voiceNames?.[voz] ?? voz,
        }));
  return (
    <CatalogPicker
      items={[
        { id: "", name: gt`Your voice` },
        ...vozes,
        // A voice chosen on another device, or with another provider, is still the one in use.
        ...(atual !== null && !vozes.some((voz) => voz.id === atual.voice)
          ? [{ id: atual.voice, name: atual.voice }]
          : []),
      ]}
      value={atual?.voice ?? ""}
      onChange={({ id }) =>
        props.onChange(
          id === ""
            ? null
            : id === atual?.voice
              ? atual
              : {
                  provider: servico ?? "system",
                  environmentId: servico === null ? null : daPessoa.environmentId,
                  model: servico === null ? "" : modelo,
                  voice: id,
                  language: daPessoa.language,
                },
        )
      }
      footer={
        falhou || (servico !== null && ligacao === null)
          ? gt`Could not load speech models. Check the environment connection and speech server setup.`
          : undefined
      }
      searchLabel={gt`Search voices`}
      placeholder={gt`Search voices`}
      empty={<T>No voice matches.</T>}
      showAllLabel={(count) =>
        gt`${plural({ count }, { one: part`Show all ${{ count }} voices`, other: part`Show all ${{ count }} voices` })}`
      }
      describe={() => undefined}
    />
  );
}

/** The choice is only a file on the phone until it is saved. */
export function useEscolherImagem(onEscolhida: (imagem: DraftComposerImageAttachment) => void) {
  const gt = useGT();
  const [aEscolher, setAEscolher] = useState(false);
  const escolher = async () => {
    if (aEscolher) return;
    setAEscolher(true);
    const resultado = await escolherImagem();
    setAEscolher(false);
    if (resultado._tag === "Failure") {
      Dialog.alert(gt`This image can't be used`, resultado.error);
    } else if (resultado.value !== null) {
      onEscolhida(resultado.value);
    }
  };
  return { aEscolher, escolher: () => void escolher() };
}

export interface SkillParaEscolher {
  readonly name: string;
  readonly path: string;
  readonly description: string;
}

const SEM_PASTA = Atom.make(false);

/** The skills this machine already has, once each: two providers can list the same one. */
export function useSkillsDaMaquina(environmentId: EnvironmentId): ReadonlyArray<SkillParaEscolher> {
  const config = useEnvironmentServerConfig(environmentId);
  // Some agents only list a person's skills for a folder, as the "/" menu of a chat does.
  const pasta = config?.scratchWorkspaceRoot ?? null;
  useAtomValue(pasta === null ? SEM_PASTA : aLerSkillsDaPasta({ environmentId, cwd: pasta }));
  const porNome = new Map<string, SkillParaEscolher>();
  for (const provider of config?.providers ?? []) {
    for (const skill of resolveProviderSkillsForCwd(provider, pasta)) {
      if (!skill.enabled || porNome.has(skill.name)) continue;
      porNome.set(skill.name, {
        name: skill.name,
        path: skill.path,
        description: skill.shortDescription ?? skill.description ?? "",
      });
    }
  }
  return [...porNome.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export function EscolhaDeSkills(props: {
  readonly title?: string;
  readonly skills: ReadonlyArray<SkillParaEscolher>;
  readonly escolhidas: ReadonlySet<string>;
  readonly onChange: (path: string, escolhida: boolean) => void;
  readonly disabled?: boolean;
  readonly problem?: string | undefined;
}) {
  return (
    <ListSection separated title={props.title} problem={props.problem}>
      {props.skills.map((skill) => (
        <ListToggleRow
          key={skill.path}
          label={skill.name}
          description={skill.description === "" ? undefined : skill.description}
          value={props.escolhidas.has(skill.path)}
          disabled={props.disabled}
          onValueChange={(escolhida) => props.onChange(skill.path, escolhida)}
        />
      ))}
    </ListSection>
  );
}
