// Joca Studio — ROT-TAREFAS: a verificação do JOCA de uma tarefa agendada, entre o que o servidor guarda
// (`JocaRoutineConfig`) e os campos do editor. Puro e testável sem o GT.
import {
  JocaRoutineConfig,
  type JocaRoutineCheck,
  type JocaRoutineCheckKind,
  type JocaRoutineDelivery,
  jocaRoutineDeliveryDefault,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";

/** «Nada» é a verificação `always`: a tarefa corre sempre. */
export type TipoDeVerificacao = "none" | Exclude<JocaRoutineCheckKind, "always" | "unconnected">;

export const TIPOS_DE_VERIFICACAO: ReadonlyArray<TipoDeVerificacao> = [
  "none",
  "gmail",
  "page",
  "email",
  "tasks",
  "webhook",
  "workers",
  "morning",
];

// JOCA: TAREFAS — a routine kept from another version has a check no field can show, and it never
// runs, so «Nada: corre sempre» is never offered for it.
export const porConfigurar = (
  check: JocaRoutineCheckKind | undefined,
  rascunho: { readonly tipo: TipoDeVerificacao },
) => check === "unconnected" && rascunho.tipo === "none";

export const tiposOferecidos = (props: {
  readonly check: JocaRoutineCheckKind | undefined;
  readonly tipo: TipoDeVerificacao;
  readonly servicoDeTarefas: string | undefined;
}) =>
  TIPOS_DE_VERIFICACAO.filter(
    (tipo) =>
      // Tasks only once a service is connected.
      (tipo !== "tasks" || props.tipo === "tasks" || props.servicoDeTarefas !== undefined) &&
      (tipo !== "none" || props.check !== "unconnected"),
  );

/** Contrato: sem `maxPerHour`, o servidor usa 6. */
const MAX_POR_HORA_OMISSAO = 6;

export interface RascunhoDaVerificacao {
  readonly tipo: TipoDeVerificacao;
  /** Página e webhook. */
  readonly url: string;
  /** Página: o texto que a faz disparar. */
  readonly contains: string;
  readonly from: string;
  readonly subject: string;
  readonly account: string;
  readonly query: string;
  readonly newAssigned: boolean;
  readonly dueToday: boolean;
  readonly overdue: boolean;
  readonly statusChanges: boolean;
  readonly format: "json" | "rss";
  readonly secretName: string;
  readonly secretHeader: string;
  readonly itemsPath: string;
  readonly idPath: string;
  readonly stalledMinutes: string;
  /** `null` = o destino por omissão do tipo. */
  readonly delivery: JocaRoutineDelivery | null;
  readonly maxPerHour: string;
  readonly stopContains: string;
  /** `datetime-local`, na hora deste computador. */
  readonly stopUntil: string;
  readonly stopMaxFires: string;
}

export const RASCUNHO_VAZIO: RascunhoDaVerificacao = {
  tipo: "none",
  url: "",
  contains: "",
  from: "",
  subject: "",
  account: "",
  query: "",
  newAssigned: true,
  dueToday: true,
  overdue: true,
  statusChanges: true,
  format: "json",
  secretName: "",
  secretHeader: "",
  itemsPath: "",
  idPath: "",
  stalledMinutes: "30",
  delivery: null,
  maxPerHour: String(MAX_POR_HORA_OMISSAO),
  stopContains: "",
  stopUntil: "",
  stopMaxFires: "",
};

const doze = (n: number) => String(n).padStart(2, "0");

/** ISO → `datetime-local` na hora deste computador. */
function paraHoraLocal(iso: string): string {
  const data = new Date(iso);
  if (Number.isNaN(data.getTime())) return "";
  return `${data.getFullYear()}-${doze(data.getMonth() + 1)}-${doze(data.getDate())}T${doze(data.getHours())}:${doze(data.getMinutes())}`;
}

function camposDaVerificacao(check: JocaRoutineCheck): Partial<RascunhoDaVerificacao> {
  switch (check.kind) {
    case "always":
      return { tipo: "none" };
    case "page":
      return { tipo: "page", url: check.url, contains: check.contains ?? "" };
    case "email":
      return { tipo: "email", from: check.from ?? "", subject: check.subject ?? "" };
    case "gmail":
      return { tipo: "gmail", account: check.account, query: check.query ?? "" };
    case "tasks":
      return {
        tipo: "tasks",
        newAssigned: check.newAssigned ?? true,
        dueToday: check.dueToday ?? true,
        overdue: check.overdue ?? true,
        statusChanges: check.statusChanges ?? true,
      };
    case "webhook":
      return {
        tipo: "webhook",
        url: check.url,
        format: check.format,
        secretName: check.secretName ?? "",
        secretHeader: check.secretHeader ?? "",
        itemsPath: check.itemsPath ?? "",
        idPath: check.idPath ?? "",
      };
    case "workers":
      return { tipo: "workers", stalledMinutes: String(check.stalledMinutes) };
    case "morning":
      return { tipo: "morning" };
  }
}

export function rascunhoDe(config: JocaRoutineConfig | null | undefined): RascunhoDaVerificacao {
  if (config === null || config === undefined) return RASCUNHO_VAZIO;
  return {
    ...RASCUNHO_VAZIO,
    ...camposDaVerificacao(config.check),
    delivery: config.delivery ?? null,
    maxPerHour: String(config.maxPerHour ?? MAX_POR_HORA_OMISSAO),
    stopContains: config.stopWhen?.contains ?? "",
    stopUntil: config.stopWhen?.until === undefined ? "" : paraHoraLocal(config.stopWhen.until),
    stopMaxFires: config.stopWhen?.maxFires === undefined ? "" : String(config.stopWhen.maxFires),
  };
}

const texto = (valor: string) => {
  const limpo = valor.trim();
  return limpo === "" ? undefined : limpo;
};

const opcional = <K extends string>(chave: K, valor: string) => {
  const limpo = texto(valor);
  return limpo === undefined ? {} : ({ [chave]: limpo } as Record<K, string>);
};

const inteiro = (valor: string) => {
  const limpo = valor.trim();
  return /^\d+$/.test(limpo) ? Number(limpo) : Number.NaN;
};

function verificacaoDe(r: RascunhoDaVerificacao): JocaRoutineCheck {
  switch (r.tipo) {
    case "none":
      return { kind: "always" };
    case "page":
      return { kind: "page", url: r.url.trim(), ...opcional("contains", r.contains) };
    case "email":
      return { kind: "email", ...opcional("from", r.from), ...opcional("subject", r.subject) };
    case "gmail":
      return { kind: "gmail", account: r.account.trim(), ...opcional("query", r.query) };
    case "tasks":
      return {
        kind: "tasks",
        newAssigned: r.newAssigned,
        dueToday: r.dueToday,
        overdue: r.overdue,
        statusChanges: r.statusChanges,
      };
    case "webhook":
      return {
        kind: "webhook",
        url: r.url.trim(),
        format: r.format,
        ...opcional("secretName", r.secretName),
        ...opcional("secretHeader", r.secretHeader),
        ...opcional("itemsPath", r.itemsPath),
        ...opcional("idPath", r.idPath),
      };
    case "workers":
      return { kind: "workers", stalledMinutes: inteiro(r.stalledMinutes) };
    case "morning":
      return { kind: "morning" };
  }
}

export type ErroDaVerificacao = "url" | "account" | "stalledMinutes" | "maxPerHour" | "stop";

export type ConfigDoRascunho =
  | { readonly _tag: "Ok"; readonly config: JocaRoutineConfig | null }
  | { readonly _tag: "Erro"; readonly erro: ErroDaVerificacao };

const eConfig = Schema.is(JocaRoutineConfig);

/**
 * O que se grava. `null` = sem verificação e tudo por omissão: numa tarefa do dono não fica ficheiro
 * nenhum; numa rotina do JOCA fica, sem verificação.
 */
export function configDe(r: RascunhoDaVerificacao): ConfigDoRascunho {
  if ((r.tipo === "page" || r.tipo === "webhook") && texto(r.url) === undefined) {
    return { _tag: "Erro", erro: "url" };
  }
  const check = verificacaoDe(r);
  if (r.tipo === "gmail" && check.kind === "gmail" && !eConfig({ check })) {
    return { _tag: "Erro", erro: "account" };
  }
  if (check.kind === "workers" && !eConfig({ check })) {
    return { _tag: "Erro", erro: "stalledMinutes" };
  }
  const maxPerHour = inteiro(r.maxPerHour);
  if (!eConfig({ check: { kind: "always" }, maxPerHour })) {
    return { _tag: "Erro", erro: "maxPerHour" };
  }
  const ate = texto(r.stopUntil);
  const ateIso = ate === undefined ? undefined : new Date(ate);
  const maxFires = texto(r.stopMaxFires) === undefined ? undefined : inteiro(r.stopMaxFires);
  const stopWhen = {
    ...opcional("contains", r.stopContains),
    ...(ateIso === undefined || Number.isNaN(ateIso.getTime())
      ? {}
      : { until: ateIso.toISOString() }),
    ...(maxFires === undefined ? {} : { maxFires }),
  };
  const comParagem = Object.keys(stopWhen).length > 0;
  if (
    (ate !== undefined && ateIso !== undefined && Number.isNaN(ateIso.getTime())) ||
    (comParagem && !eConfig({ check: { kind: "always" }, stopWhen }))
  ) {
    return { _tag: "Erro", erro: "stop" };
  }
  const omissao =
    r.tipo === "none" &&
    (r.delivery === null || r.delivery === jocaRoutineDeliveryDefault("always")) &&
    maxPerHour === MAX_POR_HORA_OMISSAO &&
    !comParagem;
  if (omissao) return { _tag: "Ok", config: null };
  const config: JocaRoutineConfig = {
    check,
    ...(r.delivery === null ? {} : { delivery: r.delivery }),
    maxPerHour,
    ...(comParagem ? { stopWhen } : {}),
  };
  return eConfig(config) ? { _tag: "Ok", config } : { _tag: "Erro", erro: "url" };
}

/** O destino que vale: o escolhido ou o de omissão do tipo. */
export const entregaEfetiva = (r: RascunhoDaVerificacao): JocaRoutineDelivery =>
  r.delivery ?? jocaRoutineDeliveryDefault(r.tipo === "none" ? "always" : r.tipo);
