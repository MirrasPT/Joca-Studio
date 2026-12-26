/** What each one knows: the person's memory, each project's and each assistant's, and the linked folder. */
import { useAtomValue } from "@effect/atom-react";
import {
  memoryChoiceKey,
  memoryScopeKey,
  reviewModelLabel,
} from "@t3tools/client-runtime/state/joca-memoria";
import {
  AuthOrchestrationOperateScope,
  AuthSettingsWriteScope,
  type EnvironmentId,
  type JocaMemoryScope,
  type JocaMemoryWaitingResult,
} from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { useEffect, useState } from "react";

import { useRawLocationSearch } from "../../components/promptLinks/useRawLocationSearch";
import { SettingsRow, SettingsSection } from "../../components/settings/settingsLayout";
import { useOptionalSettingsScope } from "../../components/settings/SettingsScopeContext";
import { InlineButton } from "../../components/ui/button";
import {
  Select,
  SelectGroup,
  SelectGroupLabel,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { Switch } from "../../components/ui/switch";
import { useEnvironmentSettings, useUpdateEnvironmentSettings } from "../../hooks/useSettings";
import { useProjects } from "../../state/entities";
import { localEnvironmentIdAtom } from "../../state/primaryEnvironment";
import { providersIgnoringCheckedAtAtom } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import type { Resultado } from "../assistente/avisos/rpc";
import { IntervaloDaRevisao, PainelMemoria } from "../assistente/memoria/PainelMemoria";
import { useListaDosAssistentes } from "../assistentes/dados";
import { semProjetosDeAssistentes, useProjetosDosAssistentes } from "../sidebar/foraDosChats";
import { lerAEspera } from "../assistente/memoria/rpc";
import { PastaLigada } from "./PastaLigada";

export function PaginaMemoria() {
  const gt = useGT();
  const scope = useOptionalSettingsScope();
  const local = useAtomValue(localEnvironmentIdAtom);
  // The page of one assistant shares this address and already has its own memory in it.
  const endereco = new URLSearchParams(useRawLocationSearch());
  const environmentId =
    scope?.environment?.connection.phase === "connected" ? scope.environment.environmentId : local;
  if (endereco.has("assistantId")) return null;
  if (environmentId === null) {
    return (
      <SettingsSection id="joca-memoria" title={gt`Memory`}>
        <SettingsRow title={gt`No server is connected.`} />
      </SettingsSection>
    );
  }
  const pedida = endereco.get("memory") ?? "global";
  return (
    <Ligada key={`${environmentId}:${pedida}`} environmentId={environmentId} pedida={pedida} />
  );
}

interface Escolha {
  readonly environmentId: EnvironmentId;
  /** Said only with more than one computer. */
  readonly maquina?: string;
  readonly valor: string;
  readonly nome: string;
  readonly scope: JocaMemoryScope;
}

function Ligada(props: { readonly environmentId: EnvironmentId; readonly pedida: string }) {
  const { environmentId } = props;
  const gt = useGT();
  const projetos = semProjetosDeAssistentes(useProjects(), useProjetosDosAssistentes());
  const { assistentes, maquinas } = useListaDosAssistentes();
  const [valor, setValor] = useState(props.pedida);
  const [vez, setVez] = useState(0);
  const [aEspera, setAEspera] = useState<JocaMemoryWaitingResult["waiting"]>([]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the machine which memories have changes waiting, when it opens
  useEffect(() => {
    let atual = true;
    void lerAEspera(environmentId).then((resultado) => {
      if (atual && resultado._tag === "Success") setAEspera(resultado.value.waiting);
    });
    return () => {
      atual = false;
    };
  }, [environmentId]);

  const pessoa: Escolha = {
    environmentId,
    valor: "global",
    nome: gt`You, for every agent`,
    scope: { type: "global" },
  };
  const dosProjetos = projetos
    .filter((projeto) => projeto.environmentId === environmentId)
    .map(({ id, title }): Escolha => ({
      environmentId,
      valor: memoryScopeKey({ type: "project", projectId: id }),
      nome: title,
      scope: { type: "project", projectId: id },
    }));
  const dosAssistentes = assistentes.map(({ assistente, ...item }): Escolha => {
    const scope: JocaMemoryScope = { type: "assistant", assistantId: assistente.id };
    return {
      environmentId: item.environmentId,
      ...(maquinas.length > 1 ? { maquina: item.maquina } : {}),
      valor: memoryChoiceKey(item.environmentId, scope, environmentId),
      nome: assistente.name,
      scope,
    };
  });
  const escolhida =
    [...dosProjetos, ...dosAssistentes].find((escolha) => escolha.valor === valor) ?? pessoa;
  const podeMudar = useEnvironmentScope(escolhida.environmentId, AuthOrchestrationOperateScope);
  const ligada = maquinas.find(
    (maquina) => maquina.environmentId === escolhida.environmentId,
  )?.ligada;
  const mostrarAEspera = (resultado: Resultado<JocaMemoryWaitingResult>) => {
    if (resultado._tag === "Success") setAEspera(resultado.value.waiting);
  };
  const outras = aEspera.flatMap(({ scope, count, toAnswer = 0 }) => {
    const escolha = [pessoa, ...dosProjetos, ...dosAssistentes].find(
      (candidata) => candidata.valor === memoryScopeKey(scope),
    );
    return escolha === undefined || escolha.valor === escolhida.valor
      ? []
      : [{ escolha, mudancas: count - toAnswer, porResponder: toAnswer }];
  });
  const grupos = [
    { titulo: gt`Projects`, escolhas: dosProjetos },
    { titulo: gt`Assistants`, escolhas: dosAssistentes },
  ].filter(({ escolhas }) => escolhas.length > 0);

  return (
    <>
      <SettingsSection
        id="joca-memoria"
        title={gt`Memory`}
        description={gt`What agents remember from one conversation to the next. Claude, Codex and Gemini all get the same.`}
      >
        <SettingsRow
          title={gt`Whose memory`}
          description={
            escolhida.scope.type === "global"
              ? gt`Who you are and how you like things. Every agent gets it, on all your machines.`
              : escolhida.scope.type === "project"
                ? gt`What is true only in this project. Agents get it when they work there.`
                : gt`What this assistant noted. No other assistant sees it.`
          }
          control={
            <Select value={escolhida.valor} onValueChange={(novo) => novo && setValor(novo)}>
              <SelectTrigger size="sm" className="w-full sm:w-56" aria-label={gt`Whose memory`}>
                <SelectValue data-joca-sem-traducao>
                  {escolhida === pessoa ? pessoa.nome : <NomeDaEscolha escolha={escolhida} />}
                </SelectValue>
              </SelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                <SelectItem data-joca-sem-traducao hideIndicator value={pessoa.valor}>
                  {pessoa.nome}
                </SelectItem>
                {grupos.map(({ titulo, escolhas }) => (
                  <SelectGroup key={titulo}>
                    <SelectGroupLabel>{titulo}</SelectGroupLabel>
                    {escolhas.map((escolha) => (
                      <SelectItem key={escolha.valor} hideIndicator value={escolha.valor}>
                        <NomeDaEscolha escolha={escolha} />
                      </SelectItem>
                    ))}
                  </SelectGroup>
                ))}
              </SelectPopup>
            </Select>
          }
        />
        {outras.map(({ escolha, mudancas, porResponder }) => (
          <SettingsRow
            key={escolha.valor}
            title={<span data-joca-sem-traducao>{escolha.nome}</span>}
            description={
              // Each in its own element: two bare texts make one line, stuck together.
              <>
                {mudancas > 0 ? (
                  <span className="block">{gt`Changes waiting for your yes: ${{ count: mudancas }}`}</span>
                ) : null}
                {porResponder > 0 ? (
                  <span className="block">{gt`Look like a password, for you to say: ${{ count: porResponder }}`}</span>
                ) : null}
              </>
            }
            control={
              <InlineButton onClick={() => setValor(escolha.valor)}>
                <T context="opens the memory changes that wait for a yes">See</T>
              </InlineButton>
            }
          />
        ))}
        <div className="px-3 py-3 sm:px-4">
          <PainelMemoria
            key={`${escolhida.valor}:${vez}`}
            alvo={{ environmentId: escolhida.environmentId, scope: escolhida.scope }}
            desligada={!podeMudar || ligada === false}
            onMudada={() => void lerAEspera(environmentId).then(mostrarAEspera)}
          />
        </div>
      </SettingsSection>
      {/* A title given as text gets `dir`, and the translation skips that as the person's words. */}
      <SettingsSection title={<>{gt`How it fills`}</>}>
        <SettingsRow
          id="joca-memoria-revisao"
          title={gt`Save by itself`}
          description={gt`In your assistants' chats, when a job ends, a quick model looks for facts worth keeping. The chat says what was saved, with Undo. Passwords and hidden orders are refused.`}
          control={<IntervaloDaRevisao environmentId={environmentId} />}
        />
        <RevisaoNosOutrosChats environmentId={environmentId} />
        <PastaLigada environmentId={environmentId} onMudada={() => setVez((vez) => vez + 1)} />
      </SettingsSection>
    </>
  );
}

const NomeDaEscolha = ({ escolha }: { readonly escolha: Escolha }) => (
  <span data-joca-sem-traducao>
    {escolha.maquina === undefined ? escolha.nome : `${escolha.nome} · ${escolha.maquina}`}
  </span>
);

function RevisaoNosOutrosChats({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const ligada = useEnvironmentSettings(environmentId, (s) => s.jocaMemoryReviewAllChats);
  const escolhido = useEnvironmentSettings(environmentId, (s) => s.textGenerationModelSelection);
  const providers = useAtomValue(providersIgnoringCheckedAtAtom(environmentId));
  const updateSettings = useUpdateEnvironmentSettings(environmentId);
  const podeMudar = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  return (
    <SettingsRow
      id="joca-memoria-todos"
      title={gt`Also in your other chats`}
      description={gt`Part of each conversation, up to 16,000 characters at a time, is sent to ${{ model: reviewModelLabel(providers, escolhido) }}, the model the app writes its short texts with. Off, those chats are never sent.`}
      control={
        <Switch
          checked={ligada}
          disabled={!podeMudar}
          aria-label={gt`Also in your other chats`}
          onCheckedChange={(on) => updateSettings({ jocaMemoryReviewAllChats: on })}
        />
      }
    />
  );
}
