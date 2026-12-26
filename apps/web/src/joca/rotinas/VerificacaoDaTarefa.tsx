// Joca Studio — ROT-TAREFAS: as rotinas do JOCA são tarefas agendadas. Numa tarefa, «Before running,
// check…» (a verificação barata antes de correr), e junto ao «Tell JOCA» o destino das novidades, o
// limite por hora e quando parar. Grava-se direto, sem cartão, quando o editor grava a tarefa.
import type {
  EnvironmentId,
  JocaRoutineCheck,
  JocaRoutineCheckKind,
  JocaRoutineDelivery,
  RuntimeMode,
  ScheduledTask,
  ScheduledTaskId,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { type ReactNode, useId, useState } from "react";

import { Badge } from "../../components/ui/badge";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { Switch } from "../../components/ui/switch";
import { toastManager } from "../../components/ui/toast";
import {
  etiquetaDoBloqueio,
  rotuloDaEntrega,
  rotuloDaVerificacao,
} from "../assistente/avisos/logica";
import { mudarVerificacao, useRotinasDoAmbiente } from "./rotinasDoAmbiente";
import {
  configDe,
  entregaEfetiva,
  type ErroDaVerificacao,
  porConfigurar,
  rascunhoDe,
  type RascunhoDaVerificacao,
  TIPOS_DE_VERIFICACAO,
  type TipoDeVerificacao,
  tiposOferecidos,
} from "./verificacao.logic";
import { textoDoEcra } from "~/joca/i18n/texto";

const ENTREGAS: ReadonlyArray<JocaRoutineDelivery> = ["chat", "notice", "both"];

export interface VerificacaoDaTarefa {
  /** O servidor respondeu: há JOCA neste ambiente. */
  readonly disponivel: boolean;
  /** O nome do serviço de tarefas ligado, se houver. */
  readonly servicoDeTarefas: string | undefined;
  /** O tipo da verificação gravada, mesmo a que os campos não mostram. */
  readonly checkGuardado: JocaRoutineCheckKind | undefined;
  readonly rascunho: RascunhoDaVerificacao;
  readonly mudar: (mudanca: Partial<RascunhoDaVerificacao>) => void;
  /** Antes de gravar a tarefa: a razão, traduzida, por que a verificação não serve. */
  readonly erro: () => string | null;
  /** Com verificação, a corrida só lê (conteúdo de terceiros entra no pedido). */
  readonly modoDeExecucao: (atual: RuntimeMode) => RuntimeMode;
  readonly gravar: (taskId: ScheduledTaskId) => Promise<void>;
}

export function useVerificacaoDaTarefa(
  environmentId: EnvironmentId,
  task: ScheduledTask | null,
): VerificacaoDaTarefa {
  const gt = useGT();
  const { snapshot } = useRotinasDoAmbiente(environmentId);
  const resumo =
    task === null ? undefined : snapshot?.routines.find((routine) => routine.id === task.id);
  const inicial = rascunhoDe(resumo?.config);
  const [editado, setEditado] = useState<RascunhoDaVerificacao | null>(null);
  const rascunho = editado ?? inicial;

  const mensagem = (erro: ErroDaVerificacao): string => {
    switch (erro) {
      case "url":
        return gt`Enter the address the check reads.`;
      case "account":
        return gt`Enter the Gmail account as it is named in Settings → Connections, for example personal.`;
      case "stalledMinutes":
        return gt`Enter between 10 and 240 minutes.`;
      case "maxPerHour":
        return gt`Enter between 1 and 12 runs per hour.`;
      case "stop":
        return gt`Check when the task stops: a date, or between 1 and 1000 runs.`;
    }
  };

  return {
    disponivel: snapshot !== null,
    servicoDeTarefas: snapshot?.tasksService?.name,
    checkGuardado: resumo?.check,
    rascunho,
    mudar: (mudanca) => setEditado({ ...rascunho, ...mudanca }),
    erro: () => {
      if (editado === null) return null;
      const resultado = configDe(editado);
      return resultado._tag === "Erro" ? mensagem(resultado.erro) : null;
    },
    modoDeExecucao: (atual) =>
      rascunho.tipo !== "none"
        ? "approval-required"
        : // Taking the check off gives an owner's task back the default mode; JOCA's own
          // routines (made by the server) always ask for approval.
          editado !== null && inicial.tipo !== "none" && task?.createdBy !== "system"
          ? "full-access"
          : atual,
    gravar: async (taskId) => {
      if (editado === null) return;
      const resultado = configDe(editado);
      if (resultado._tag === "Erro") return;
      if (resumo === undefined && resultado.config === null) return;
      const gravado = await mudarVerificacao(environmentId, taskId, resultado.config);
      if (gravado._tag === "Failure") {
        toastManager.add({
          type: "error",
          title: gt`Couldn't save the assistant's check`,
          description: textoDoEcra(gravado.error),
        });
      }
    },
  };
}

function rotuloDoTipo(
  tipo: TipoDeVerificacao,
  resolve: ReturnType<typeof useMessages>,
  servico: string | undefined,
) {
  return tipo === "none" ? null : rotuloDaVerificacao(tipo, resolve, servico);
}

function Campo(props: { readonly label: string; readonly children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{props.label}</Label>
      {props.children(id)}
    </div>
  );
}

/** «Before running, check…»: nada, ou uma das verificações com os campos dela. */
export function CampoVerificacao(props: {
  readonly estado: VerificacaoDaTarefa;
  readonly disabled: boolean;
}) {
  const gt = useGT();
  const messages = useMessages();
  const { rascunho, mudar } = props.estado;
  const texto = (
    label: string,
    campo: keyof RascunhoDaVerificacao,
    extra: { readonly placeholder?: string; readonly type?: string } = {},
  ) => (
    <Campo label={label}>
      {(id) => (
        <Input
          id={id}
          size="sm"
          type={extra.type ?? "text"}
          placeholder={extra.placeholder}
          value={String(rascunho[campo])}
          disabled={props.disabled}
          onChange={(event) => mudar({ [campo]: event.target.value })}
        />
      )}
    </Campo>
  );
  const interruptor = (
    label: string,
    campo: "newAssigned" | "dueToday" | "overdue" | "statusChanges",
  ) => (
    <label className="flex items-center justify-between gap-3 text-xs">
      <span>{label}</span>
      <Switch
        size="sm"
        checked={rascunho[campo]}
        disabled={props.disabled}
        onCheckedChange={(checked) => mudar({ [campo]: Boolean(checked) })}
      />
    </label>
  );
  return (
    <div className="space-y-3">
      <Campo label={gt`Before running, check…`}>
        {(id) => (
          <Select
            value={rascunho.tipo}
            disabled={props.disabled}
            onValueChange={(value) => {
              const tipo = TIPOS_DE_VERIFICACAO.find((item) => item === value);
              if (tipo !== undefined && tipo !== rascunho.tipo) mudar({ tipo });
            }}
          >
            <SelectTrigger size="sm" id={id}>
              <SelectValue>
                {porConfigurar(props.estado.checkGuardado, rascunho)
                  ? rotuloDaVerificacao("unconnected", messages)
                  : (rotuloDoTipo(rascunho.tipo, messages, props.estado.servicoDeTarefas) ??
                    gt`Nothing: always run`)}
              </SelectValue>
            </SelectTrigger>
            <SelectPopup align="start" alignItemWithTrigger={false}>
              {tiposOferecidos({
                check: props.estado.checkGuardado,
                tipo: rascunho.tipo,
                servicoDeTarefas: props.estado.servicoDeTarefas,
              }).map((tipo) => (
                <SelectItem key={tipo} hideIndicator value={tipo}>
                  {rotuloDoTipo(tipo, messages, props.estado.servicoDeTarefas) ??
                    gt`Nothing: always run`}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        )}
      </Campo>
      {rascunho.tipo === "none" ? null : (
        <p className="text-xs text-muted-foreground">
          {gt`The check runs first and costs nothing when there is no news. With a check, the task only reads: anything else waits for your approval.`}
        </p>
      )}
      {rascunho.tipo === "gmail" ? (
        <div className="grid gap-3 sm:grid-cols-2">
          {texto(gt`Gmail account`, "account", { placeholder: "personal" })}
          {texto(gt`Search (optional)`, "query", { placeholder: "is:unread" })}
        </div>
      ) : rascunho.tipo === "page" ? (
        <div className="grid gap-3 sm:grid-cols-2">
          {texto(gt`Page address`, "url", { placeholder: "https://", type: "url" })}
          {texto(gt`Fires when it shows (optional)`, "contains")}
        </div>
      ) : rascunho.tipo === "email" ? (
        <div className="grid gap-3 sm:grid-cols-2">
          {texto(gt`From (optional)`, "from")}
          {texto(gt`Subject (optional)`, "subject")}
        </div>
      ) : rascunho.tipo === "tasks" ? (
        <div className="space-y-2">
          {interruptor(gt`New tasks for you`, "newAssigned")}
          {interruptor(gt`Due today`, "dueToday")}
          {interruptor(gt`Late tasks`, "overdue")}
          {interruptor(gt`Status changes`, "statusChanges")}
        </div>
      ) : rascunho.tipo === "webhook" ? (
        <div className="grid gap-3 sm:grid-cols-2">
          {texto(gt`Address`, "url", { placeholder: "https://", type: "url" })}
          <Campo label={gt`Format`}>
            {(id) => (
              <Select
                value={rascunho.format}
                disabled={props.disabled}
                onValueChange={(value) => {
                  if (value === "json" || value === "rss") mudar({ format: value });
                }}
              >
                <SelectTrigger size="sm" id={id}>
                  <SelectValue>{rascunho.format.toUpperCase()}</SelectValue>
                </SelectTrigger>
                <SelectPopup align="start" alignItemWithTrigger={false}>
                  {(["json", "rss"] as const).map((formato) => (
                    <SelectItem key={formato} hideIndicator value={formato}>
                      {formato.toUpperCase()}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            )}
          </Campo>
          {texto(gt`Secret name in the vault (optional)`, "secretName")}
          {texto(gt`Secret header (optional)`, "secretHeader")}
          {rascunho.format === "json" ? (
            <>
              {texto(gt`Path to the items (optional)`, "itemsPath", { placeholder: "data.orders" })}
              {texto(gt`Path to each item's id (optional)`, "idPath", { placeholder: "id" })}
            </>
          ) : null}
        </div>
      ) : rascunho.tipo === "workers" ? (
        <div className="grid gap-3 sm:grid-cols-2">
          {texto(gt`Stalled for (minutes)`, "stalledMinutes", { type: "number" })}
        </div>
      ) : null}
    </div>
  );
}

/** Junto ao «Tell JOCA»: para onde vão as novidades, o limite por hora e quando parar. */
export function CampoEntrega(props: {
  readonly estado: VerificacaoDaTarefa;
  readonly disabled: boolean;
}) {
  const gt = useGT();
  const messages = useMessages();
  const { rascunho, mudar } = props.estado;
  const entrega = entregaEfetiva(rascunho);
  const campo = (
    label: string,
    chave: "maxPerHour" | "stopContains" | "stopUntil" | "stopMaxFires",
    type: string,
  ) => (
    <Campo label={label}>
      {(id) => (
        <Input
          id={id}
          size="sm"
          type={type}
          value={rascunho[chave]}
          disabled={props.disabled}
          onChange={(event) => mudar({ [chave]: event.target.value })}
        />
      )}
    </Campo>
  );
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Campo label={gt`News goes to`}>
        {(id) => (
          <Select
            value={entrega}
            disabled={props.disabled}
            onValueChange={(value) => {
              const escolhida = ENTREGAS.find((item) => item === value);
              if (escolhida !== undefined && escolhida !== entrega) mudar({ delivery: escolhida });
            }}
          >
            <SelectTrigger size="sm" id={id}>
              <SelectValue>{rotuloDaEntrega(entrega, messages)}</SelectValue>
            </SelectTrigger>
            <SelectPopup align="start" alignItemWithTrigger={false}>
              {ENTREGAS.map((item) => (
                <SelectItem key={item} hideIndicator value={item}>
                  {rotuloDaEntrega(item, messages)}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        )}
      </Campo>
      {campo(gt`At most per hour`, "maxPerHour", "number")}
      {campo(gt`Stop when the answer says (optional)`, "stopContains", "text")}
      {campo(gt`Stop on (optional)`, "stopUntil", "datetime-local")}
      {campo(gt`Stop after this many runs (optional)`, "stopMaxFires", "number")}
    </div>
  );
}

function descreverVerificacao(
  check: JocaRoutineCheck,
  gt: ReturnType<typeof useGT>,
  servico: string | undefined,
): string | null {
  switch (check.kind) {
    case "always":
      return null;
    case "gmail":
      return gt`Checks Gmail (${{ account: check.account }})`;
    case "page":
      return gt`Checks the page ${{ url: check.url }}`;
    case "email":
      return gt`Checks new emails`;
    case "tasks":
      return servico === undefined ? gt`Checks tasks` : gt`Checks tasks from ${{ name: servico }}`;
    case "webhook":
      return gt`Checks ${{ url: check.url }}`;
    case "workers":
      return gt`Checks for stalled workers`;
    case "morning":
      return gt`Prepares the morning summary`;
  }
}

/** Na linha da tarefa: o que verifica, para onde vão as novidades e se está pronta a ligar. */
export function ResumoDaVerificacao(props: {
  readonly environmentId: EnvironmentId;
  readonly task: ScheduledTask;
}) {
  const gt = useGT();
  const messages = useMessages();
  const { snapshot } = useRotinasDoAmbiente(props.environmentId);
  const resumo = snapshot?.routines.find((routine) => routine.id === props.task.id);
  if (resumo === undefined) return null;
  const verifica =
    resumo.config === undefined
      ? rotuloDaVerificacao(resumo.check, messages, snapshot?.tasksService?.name)
      : descreverVerificacao(resumo.config.check, gt, snapshot?.tasksService?.name);
  // An unconnected routine already says what it needs.
  const bloqueio =
    resumo.check === "unconnected" ? null : etiquetaDoBloqueio(resumo.blocked, messages);
  return (
    <>
      {resumo.preset !== null && !props.task.enabled ? (
        <Badge variant="info">{gt`Ready to turn on`}</Badge>
      ) : null}
      <span>
        {verifica === null ? null : `${verifica} · `}
        {resumo.delivery === "chat"
          ? gt`News goes to the assistant's chat`
          : resumo.delivery === "notice"
            ? gt`News goes to notices`
            : gt`News goes to the chat and to notices`}
      </span>
      {bloqueio === null ? null : <span className="text-warning-foreground">{bloqueio}</span>}
    </>
  );
}
