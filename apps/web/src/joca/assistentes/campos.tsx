import { useAtomValue } from "@effect/atom-react";
import { resolveProviderSkillsForCwd } from "@t3tools/client-runtime/providerSkills";
import { scheduledTaskDefaultModel } from "@t3tools/client-runtime/scheduled-task-model";
import {
  skillMatches,
  SKILLS_WITH_SEARCH,
  skillTitle,
} from "@t3tools/client-runtime/state/joca-skills";
import { getSpeechSynthesisModels } from "@t3tools/client-runtime/voice-input";
import type {
  EnvironmentId,
  JocaAssistantVoice,
  ModelSelection,
  ProviderInstanceId,
  SpeechSynthesisProvider,
} from "@t3tools/contracts";
import { serveParaAssistentes } from "@t3tools/shared/jocaFornecedores";
import { pickModelSelection } from "@t3tools/shared/model";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import { T, useGT } from "gt-react";
import { useEffect, useRef, useState } from "react";

import { ProviderModelPicker } from "../../components/chat/ProviderModelPicker";
import { CatalogCombobox } from "../../components/settings/CatalogCombobox";
import { useCloudRead } from "../../components/settings/CloudVoiceConfiguration";
import { SETTINGS_PICKER_TRIGGER_CLASSNAME } from "../../components/settings/settingsLayout";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import { toastManager } from "../../components/ui/toast";
import { useClientSettings, useEnvironmentSettings } from "../../hooks/useSettings";
import { getCustomModelOptionsByInstance } from "../../modelSelection";
import { providerInstanceEntriesFor } from "../../providerInstances";
import { providersIgnoringCheckedAtAtom, serverEnvironment } from "../../state/server";
import { usePreparedConnection } from "../../state/session";
import { AvisoDeLeitura, useMotivoForaDosAssistentes } from "../permissoes/AvisoDeLeitura";
import { aLerSkillsDaPasta } from "../skills/rpc";
import { problemaDaImagem, TIPOS_DE_IMAGEM } from "./enviarImagem";

/** Null is the app's own choice, so an assistant follows it when it changes. */
export function CampoDoModelo(props: {
  readonly environmentId: EnvironmentId;
  readonly value: ModelSelection | null;
  readonly onChange: (value: ModelSelection | null) => void;
  readonly disabled?: boolean;
}) {
  const gt = useGT();
  const settings = useEnvironmentSettings(props.environmentId);
  const providers = useAtomValue(providersIgnoringCheckedAtAtom(props.environmentId));
  const entries = providerInstanceEntriesFor(providers, settings, null);
  const motivo = useMotivoForaDosAssistentes(providers);
  // The server takes the app's choice only from the providers an assistant can use.
  const servem = providers.filter(({ driver }) => serveParaAssistentes(driver));
  const escolhido = props.value ?? scheduledTaskDefaultModel({ settings, providers: servem }, null);
  const instanceId = escolhido?.instanceId ?? entries[0]?.instanceId ?? ("" as ProviderInstanceId);
  const model = escolhido?.model ?? "";
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <ProviderModelPicker
          environmentId={props.environmentId}
          disabled={props.disabled === true}
          activeInstanceId={instanceId}
          model={model}
          lockedProvider={null}
          instanceEntries={entries}
          modelOptionsByInstance={getCustomModelOptionsByInstance(
            settings,
            providers,
            instanceId,
            model,
          )}
          isComposerOwned={false}
          getModelDisabledReason={motivo}
          triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
          triggerAriaLabel={gt`The assistant's model`}
          {...(props.value === null ? { triggerLabel: gt`The app's model` } : {})}
          onInstanceModelChange={(instancia, modelo) =>
            props.onChange(pickModelSelection(props.value, instancia, modelo))
          }
        />
        {props.value === null ? null : (
          <Button
            size="sm"
            variant="ghost"
            disabled={props.disabled}
            onClick={() => props.onChange(null)}
          >
            <T>Use the app's model</T>
          </Button>
        )}
      </div>
      {/* With no model that serves, the picker still names one: a warning about it would mislead. */}
      {escolhido === null && providers.length > 0 ? (
        <p className="max-w-sm text-warning-foreground text-xs">
          {gt`No model on this computer works in assistants yet. Set up Claude, Codex, OpenCode or Antigravity.`}
        </p>
      ) : (
        <AvisoDeLeitura
          provider={providers.find((provider) => provider.instanceId === instanceId)}
          className="max-w-sm text-warning-foreground text-xs"
        />
      )}
    </div>
  );
}

function useVozesDoComputador() {
  const [vozes, setVozes] = useState<ReadonlyArray<SpeechSynthesisVoice>>([]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- The browser loads its installed voices asynchronously.
  useEffect(() => {
    if (!("speechSynthesis" in window)) return;
    const ler = () => setVozes(speechSynthesis.getVoices());
    ler();
    speechSynthesis.addEventListener("voiceschanged", ler);
    return () => speechSynthesis.removeEventListener("voiceschanged", ler);
  }, []);
  return vozes;
}

/** Null is the person's own voice. The others come from the speech provider set in Settings. */
export function CampoDaVoz(props: {
  readonly value: JocaAssistantVoice | null;
  readonly onChange: (value: JocaAssistantVoice | null) => void;
  readonly disabled?: boolean;
}) {
  const gt = useGT();
  const daPessoa = useClientSettings((settings) => settings.readAloud);
  const doComputador = useVozesDoComputador();
  const servico =
    daPessoa.provider === "off" || daPessoa.provider === "system" ? null : daPessoa.provider;
  const ligacao = Option.getOrNull(
    usePreparedConnection(servico === null ? null : daPessoa.environmentId),
  );
  const [lido] = useCloudRead(ligacao, (pronta) =>
    getSpeechSynthesisModels(pronta, (servico ?? "local") as SpeechSynthesisProvider),
  );
  const catalogo = AsyncResult.isSuccess(lido) ? lido.value : null;
  const modelo = daPessoa.model || catalogo?.defaultModel || "";
  const doModelo = catalogo?.models.find((entrada) => entrada.id === modelo);
  const vozes =
    servico === null
      ? doComputador.map((voz) => ({ id: voz.voiceURI, name: voz.name }))
      : (doModelo?.voices ?? []).map((voz) => ({
          id: voz,
          name: doModelo?.voiceNames?.[voz] ?? voz,
        }));
  const atual = props.value;
  const itens = [
    ...vozes,
    // A voice chosen on another device, or with another provider, is still the one in use.
    ...(atual !== null && !vozes.some((voz) => voz.id === atual.voice)
      ? [{ id: atual.voice, name: atual.voice }]
      : []),
  ];
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <CatalogCombobox
        items={itens}
        value={atual?.voice ?? ""}
        onChange={(voz) => {
          if (voz === "" || voz === atual?.voice) return;
          props.onChange({
            provider: servico ?? "system",
            environmentId: servico === null ? null : daPessoa.environmentId,
            model: servico === null ? "" : modelo,
            voice: voz,
            language: daPessoa.language,
          });
        }}
        disabled={props.disabled === true}
        label={gt`The assistant's voice`}
        placeholder={gt`Your voice`}
        empty={<T>No voice matches.</T>}
        showIds={false}
      />
      {atual === null ? null : (
        <Button
          size="sm"
          variant="ghost"
          disabled={props.disabled}
          onClick={() => props.onChange(null)}
        >
          <T>Use your voice</T>
        </Button>
      )}
    </div>
  );
}

/** A photo or a GIF; the choice is only a file until it is saved. */
export function BotaoDaImagem(props: {
  readonly onChange: (ficheiro: File) => void;
  readonly disabled?: boolean;
}) {
  const gt = useGT();
  const campo = useRef<HTMLInputElement>(null);
  return (
    <>
      <Button
        size="sm"
        variant="outline"
        disabled={props.disabled}
        onClick={() => campo.current?.click()}
      >
        <T>Choose a photo or GIF</T>
      </Button>
      <input
        ref={campo}
        type="file"
        accept={TIPOS_DE_IMAGEM}
        hidden
        aria-label={gt`Photo or GIF`}
        onChange={(event) => {
          const ficheiro = event.target.files?.[0];
          // The same file can be chosen again after a failure.
          event.target.value = "";
          if (ficheiro === undefined) return;
          const problema = problemaDaImagem(ficheiro);
          if (problema === null) return props.onChange(ficheiro);
          toastManager.add({
            type: "error",
            title: gt`This image can't be used`,
            description:
              problema === "tipo"
                ? gt`It has to be a PNG, JPEG, WebP or GIF.`
                : gt`It has to be smaller than 8 MB.`,
          });
        }}
      />
    </>
  );
}

export interface SkillParaEscolher {
  readonly name: string;
  readonly path: string;
  readonly description: string;
}

const SEM_PASTA = Atom.make(false);

/** The skills this machine already has, once each: two providers can list the same one. */
export function useSkillsDaMaquina(environmentId: EnvironmentId): ReadonlyArray<SkillParaEscolher> {
  const providers = useAtomValue(providersIgnoringCheckedAtAtom(environmentId));
  // Some agents only list a person's skills for a folder, as the "/" menu of a chat does.
  const pasta = useAtomValue(
    serverEnvironment.configValueAtom(environmentId),
    (config) => config?.scratchWorkspaceRoot ?? null,
  );
  useAtomValue(pasta === null ? SEM_PASTA : aLerSkillsDaPasta({ environmentId, cwd: pasta }));
  const porNome = new Map<string, SkillParaEscolher>();
  for (const provider of providers) {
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
  readonly skills: ReadonlyArray<SkillParaEscolher>;
  readonly escolhidas: ReadonlySet<string>;
  /** What each one does in plain words, by name. */
  readonly explicadas: Readonly<Record<string, string>>;
  readonly onChange: (path: string, escolhida: boolean) => void;
  readonly disabled?: boolean;
}) {
  const gt = useGT();
  const [procura, setProcura] = useState("");
  const visiveis = props.skills.filter(({ name, description }) =>
    skillMatches(procura, name, description, props.explicadas[name] ?? ""),
  );
  return (
    <div className="flex min-w-0 flex-col gap-2">
      {props.skills.length < SKILLS_WITH_SEARCH ? null : (
        <Input
          type="search"
          value={procura}
          onChange={(event) => setProcura(event.currentTarget.value)}
          placeholder={gt`Find a skill`}
          aria-label={gt`Find a skill`}
        />
      )}
      {visiveis.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          <T>No skill like that</T>
        </p>
      ) : null}
      <ul className="flex max-h-72 flex-col overflow-y-auto">
        {visiveis.map((skill) => {
          const { title, plugin } = skillTitle(skill.name);
          const frase = props.explicadas[skill.name] ?? skill.description;
          return (
            <li key={skill.path}>
              <Label className="my-1.5 flex min-h-6 cursor-pointer">
                <Checkbox
                  className="shrink-0"
                  checked={props.escolhidas.has(skill.path)}
                  disabled={props.disabled}
                  onCheckedChange={(escolhida) => props.onChange(skill.path, escolhida === true)}
                />
                <span className="flex min-w-0 flex-col wrap-anywhere" data-joca-sem-traducao>
                  <span className="text-sm">
                    {title}
                    {plugin === null ? null : (
                      <span className="font-normal text-muted-foreground"> · {plugin}</span>
                    )}
                  </span>
                  {frase === "" ? null : (
                    <span className="line-clamp-2 text-xs font-normal text-muted-foreground">
                      {frase}
                    </span>
                  )}
                </span>
              </Label>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
