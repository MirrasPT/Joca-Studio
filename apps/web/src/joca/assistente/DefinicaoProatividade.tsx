import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, JocaProactivity } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useId, useState } from "react";

import { SettingsRow } from "../../components/settings/settingsLayout";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Radio, RadioGroup } from "../../components/ui/radio-group";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { Switch } from "../../components/ui/switch";
import { useEnvironmentSettings, useUpdateEnvironmentSettings } from "../../hooks/useSettings";
import { readLocalApi } from "../../localApi";
import { useServerConfigs } from "../../state/entities";
import { localEnvironmentIdAtom } from "../../state/primaryEnvironment";
import { ambienteDoJocaAtom } from "./casa";
import { SemAssistente } from "./SemAssistente";

type Nivel = JocaProactivity["level"];
type Interruptor =
  | "wakeOnWorkerDone"
  | "wakeOnWorkerBlocked"
  | "wakeOnRoutines"
  | "autoNudgeStalled";

const NIVEIS: ReadonlyArray<Nivel> = ["passive", "balanced", "proactive"];
const POR_HORA = [1, 2, 3, 4, 6, 10, 15, 20, 30];

export function JocaProatividadeRow() {
  const gt = useGT();
  const environmentId = useAtomValue(ambienteDoJocaAtom);
  const configs = useServerConfigs();
  if (environmentId === null || !configs.get(environmentId)?.jocaWorkspaceRoot) {
    return <SemAssistente title={gt`When it may talk to you`} />;
  }
  return (
    <SettingsRow
      title={gt`When it may talk to you`}
      description={gt`What makes the assistant write without being asked, and how often. What you ask its bots for always comes back to the chat.`}
    >
      <DaMaquina environmentId={environmentId} />
    </SettingsRow>
  );
}

function DaMaquina(props: { readonly environmentId: EnvironmentId }) {
  const proatividade = useEnvironmentSettings(props.environmentId, (s) => s.jocaProactivity);
  const updateSettings = useUpdateEnvironmentSettings(props.environmentId);
  return (
    <OpcoesDeProatividade
      value={proatividade}
      onChange={(jocaProactivity) => updateSettings({ jocaProactivity })}
    />
  );
}

export function OpcoesDeProatividade(props: {
  readonly value: JocaProactivity;
  readonly onChange: (value: JocaProactivity) => void;
  readonly disabled?: boolean;
}) {
  const gt = useGT();
  const nivelId = useId();
  const { value: proatividade, disabled = false } = props;
  const mudar = (patch: Partial<JocaProactivity>) => props.onChange({ ...proatividade, ...patch });

  const niveis: Record<Nivel, { readonly nome: string; readonly explicacao: string }> = {
    passive: {
      nome: gt`Passive`,
      explicacao: gt`Answers what you ask and brings back what its bots did for you. Never comes to you on its own.`,
    },
    balanced: {
      nome: gt`Balanced`,
      explicacao: gt`Tells you about news, finished work and blockers, suggests the next step and waits for your yes.`,
    },
    proactive: {
      nome: gt`Proactive`,
      explicacao: gt`Also gets ahead with safe reading, sorting and drafts, and suggests priorities. Nothing irreversible without your yes.`,
    },
  };
  const interruptores: ReadonlyArray<{ readonly chave: Interruptor; readonly nome: string }> = [
    { chave: "wakeOnWorkerDone", nome: gt`Tell me when a project's work finishes` },
    { chave: "wakeOnWorkerBlocked", nome: gt`Bring questions and blockers to the chat` },
    { chave: "wakeOnRoutines", nome: gt`Let routines talk to me in the chat` },
    { chave: "autoNudgeStalled", nome: gt`Unstick stopped chats on their own («Continua.»)` },
  ];
  const passivo = proatividade.level === "passive";
  const porHora = POR_HORA.includes(proatividade.maxProactivePerHour)
    ? POR_HORA
    : [...POR_HORA, proatividade.maxProactivePerHour].toSorted((a, b) => a - b);

  return (
    <div className="flex flex-col gap-4 pt-2">
      <div className="flex flex-col gap-2">
        <span id={nivelId} className="text-sm">{gt`Level`}</span>
        <RadioGroup
          aria-labelledby={nivelId}
          disabled={disabled}
          value={proatividade.level}
          onValueChange={(valor) => {
            const escolhido = NIVEIS.find((nivel) => nivel === valor);
            if (escolhido !== undefined && escolhido !== proatividade.level) {
              mudar({ level: escolhido });
            }
          }}
        >
          {NIVEIS.map((nivel) => (
            <label
              key={nivel}
              className="flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2 text-sm"
            >
              <Radio value={nivel} className="mt-0.5" />
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="font-medium">{niveis[nivel].nome}</span>
                <span className="text-muted-foreground text-xs">{niveis[nivel].explicacao}</span>
              </span>
            </label>
          ))}
        </RadioGroup>
      </div>

      <div className="flex flex-col gap-2">
        {interruptores.map(({ chave, nome }) => (
          <label key={chave} className="flex items-center justify-between gap-3 text-sm">
            <span
              className={passivo && chave !== "autoNudgeStalled" ? "text-muted-foreground" : ""}
            >
              {nome}
            </span>
            <Switch
              size="sm"
              checked={proatividade[chave]}
              disabled={disabled || (passivo && chave !== "autoNudgeStalled")}
              aria-label={nome}
              onCheckedChange={(ligado) => mudar({ [chave]: ligado })}
            />
          </label>
        ))}
        {passivo ? (
          <p className="text-muted-foreground text-xs">
            {gt`What you asked its bots for always comes back to the chat. In passive mode, the rest only arrives as notices.`}
          </p>
        ) : null}
      </div>

      <label className="flex flex-wrap items-center gap-2 text-sm">
        <span className="min-w-32">{gt`Interruptions per hour`}</span>
        <Select
          disabled={disabled}
          value={String(proatividade.maxProactivePerHour)}
          onValueChange={(valor) => {
            const n = Number(valor);
            if (Number.isInteger(n) && n !== proatividade.maxProactivePerHour) {
              mudar({ maxProactivePerHour: n });
            }
          }}
        >
          <SelectTrigger size="sm" className="w-24" aria-label={gt`Interruptions per hour`}>
            <SelectValue>{String(proatividade.maxProactivePerHour)}</SelectValue>
          </SelectTrigger>
          <SelectPopup align="start" alignItemWithTrigger={false}>
            {porHora.map((n) => (
              <SelectItem key={n} hideIndicator value={String(n)}>
                {String(n)}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      </label>
    </div>
  );
}

/** Where JOCA creates a project when asked for a new one; lives with the other new-project rows. */
export function JocaPastaDosProjetosRow() {
  const environmentId = useAtomValue(ambienteDoJocaAtom);
  const configs = useServerConfigs();
  if (environmentId === null || !configs.get(environmentId)?.jocaWorkspaceRoot) return null;
  return <PastaDoJoca environmentId={environmentId} />;
}

function PastaDoJoca(props: { readonly environmentId: EnvironmentId }) {
  const pasta = useEnvironmentSettings(props.environmentId, (s) => s.jocaDefaultProjectsDir);
  const updateSettings = useUpdateEnvironmentSettings(props.environmentId);
  return (
    <PastaDosProjetos
      key={pasta ?? ""}
      environmentId={props.environmentId}
      guardada={pasta}
      guardar={(nova) => updateSettings({ jocaDefaultProjectsDir: nova })}
    />
  );
}

function PastaDosProjetos(props: {
  readonly environmentId: EnvironmentId;
  readonly guardada: string | null;
  readonly guardar: (pasta: string | null) => void;
}) {
  const gt = useGT();
  const id = useId();
  const [rascunho, setRascunho] = useState(props.guardada ?? "");
  const localId = useAtomValue(localEnvironmentIdAtom);
  // The native picker only sees this computer, so it shows only when JOCA lives here.
  const comSeletor =
    localId === props.environmentId &&
    typeof window !== "undefined" &&
    window.desktopBridge !== undefined;
  const confirmar = (valor: string) => {
    const limpo = valor.trim();
    const nova = limpo === "" ? null : limpo;
    if (nova !== props.guardada) props.guardar(nova);
  };
  const escolher = async () => {
    const escolhida = await readLocalApi()
      ?.dialogs.pickFolder()
      .catch(() => null);
    if (escolhida) confirmar(escolhida);
  };

  return (
    <SettingsRow
      title={gt`Folder for the assistants' new projects`}
      description={gt`Where an assistant creates a project when you ask for a new one. Empty: the folder that holds most of your projects.`}
      control={
        <div className="flex w-full gap-2 sm:w-72">
          <Input
            id={id}
            aria-label={gt`Folder for the assistants' new projects`}
            nativeInput
            size="sm"
            font="mono"
            spellCheck={false}
            autoComplete="off"
            value={rascunho}
            placeholder={gt`Automatic`}
            onChange={(event) => setRascunho(event.currentTarget.value)}
            onBlur={() => confirmar(rascunho)}
            onKeyDown={(event) => {
              if (event.key === "Enter") confirmar(rascunho);
            }}
          />
          {comSeletor ? (
            <Button size="sm" variant="outline" onClick={() => void escolher()}>
              {gt`Choose…`}
            </Button>
          ) : null}
        </div>
      }
    />
  );
}
