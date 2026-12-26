// Joca Studio (ROT): contas e rótulos dos avisos do JOCA no telemóvel (puros; o mínimo da web).
import type {
  EnvironmentId,
  JocaNotice,
  JocaNoticesSnapshot,
  JocaRoutineCheckKind,
  JocaRoutineDelivery,
  JocaRoutineSchedule,
  JocaRoutineSummary,
  ScheduledTaskSchedule,
  ServerConfig,
} from "@t3tools/contracts";
import { msg, mSource } from "gt-react-native";

import type { MessageResolver } from "../../i18n/messages";

// A língua do aparelho; os testes passam a sua.
const LOCALE: string | undefined = undefined;

/** A finished work of the chat on screen: the person is already looking at it. */
export const jaEstaAVer = (
  aviso: Pick<JocaNotice, "kind" | "target">,
  chatNoEcra: string | null,
): boolean =>
  aviso.kind === "done" &&
  aviso.target !== undefined &&
  chatNoEcra?.endsWith(`/${aviso.target.threadId}`) === true;

/** Os ambientes com JOCA, pela ordem em que a app os conhece. */
export function ambientesDoJoca(
  configs: ReadonlyMap<EnvironmentId, Pick<ServerConfig, "jocaWorkspaceRoot">>,
): ReadonlyArray<EnvironmentId> {
  return [...configs].flatMap(([environmentId, config]) =>
    config.jocaWorkspaceRoot ? [environmentId] : [],
  );
}

/**
 * What the notices screen shows in place of the list, or the list. The list is every machine's: it
 * shows with `ambiente`, the home one or the link's, off.
 */
export function estadoDaLista(
  todos: { readonly notices: ReadonlyArray<unknown> } | null,
  ambiente: EnvironmentId | null,
): "semServidor" | "aCarregar" | "vazia" | "avisos" {
  if (todos === null) return ambiente === null ? "semServidor" : "aCarregar";
  return todos.notices.length === 0 ? "vazia" : "avisos";
}

export function contarPorVer(snapshot: JocaNoticesSnapshot | null): number {
  return snapshot?.openCount ?? 0;
}

export function formatarQuando(iso: string, timeZone?: string, locale = LOCALE): string {
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return iso;
  const opcoes = { dateStyle: "short", timeStyle: "short" } as const;
  try {
    return new Intl.DateTimeFormat(locale, { ...opcoes, ...(timeZone ? { timeZone } : {}) }).format(
      new Date(time),
    );
  } catch {
    return new Intl.DateTimeFormat(locale, opcoes).format(new Date(time));
  }
}

export function descreverHorario(
  schedule: JocaRoutineSchedule | ScheduledTaskSchedule,
  timeZone: string,
  resolve: MessageResolver = mSource,
  locale = LOCALE,
): string {
  switch (schedule.type) {
    case "interval":
      return resolve(msg`Every ${{ minutes: Math.round(schedule.everyMs / 60_000) }} min`);
    case "once":
      return resolve(msg`Once, ${{ date: formatarQuando(schedule.runAt, timeZone, locale) }}`);
    case "fixed_time": {
      const time = schedule.timeOfDay;
      const days = [...new Set(schedule.weekdays ?? [])]
        .filter((day) => day >= 0 && day <= 6)
        .sort((a, b) => a - b);
      if (days.length === 0 || days.length === 7) {
        return resolve(msg`Every day at ${{ time }}`);
      }
      // 2024-01-07 foi um domingo; ao meio-dia UTC é o mesmo dia em qualquer fuso.
      const nomes = days
        .map((day) =>
          new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" }).format(
            new Date(Date.UTC(2024, 0, 7 + day, 12)),
          ),
        )
        .join(", ");
      return resolve(msg`${{ days: nomes }} at ${{ time }}`);
    }
    case "webhook":
      return resolve(msg`On webhook`);
  }
}

export function proximasCorridas(
  routines: ReadonlyArray<JocaRoutineSummary>,
): ReadonlyArray<JocaRoutineSummary & { readonly nextRunAt: string }> {
  return [...routines]
    .filter(
      (routine): routine is JocaRoutineSummary & { readonly nextRunAt: string } =>
        routine.enabled &&
        routine.nextRunAt !== null &&
        Number.isFinite(Date.parse(routine.nextRunAt)),
    )
    .sort((a, b) => Date.parse(a.nextRunAt) - Date.parse(b.nextRunAt));
}

export function rotuloDaVerificacao(
  kind: JocaRoutineCheckKind,
  resolve: MessageResolver = mSource,
  // JOCA: TAREFAS — the name the owner gave the connected task service.
  servico?: string,
): string {
  switch (kind) {
    case "always":
      return resolve(msg`Always`);
    case "page":
      return resolve(msg`Page`);
    case "email":
      return resolve(msg`Email`);
    case "gmail":
      // oxlint-disable-next-line t3code/no-untranslated-copy -- product name
      return "Gmail";
    case "workers":
      return resolve(msg`Workers`);
    case "morning":
      return resolve(msg`Morning summary`);
    case "tasks":
      return servico === undefined
        ? resolve(msg`Tasks`)
        : resolve(msg`Tasks from ${{ name: servico }}`);
    case "unconnected":
      return resolve(msg`Needs to be set up`);
    case "webhook":
      return resolve(msg`Orders and webhooks`);
  }
}

/** JOCA-V2: o que uma rotina feita (preset) vigia, em uma frase (como na web). */
export function descricaoDaVerificacao(
  kind: JocaRoutineCheckKind,
  resolve: MessageResolver = mSource,
): string {
  switch (kind) {
    case "email":
    case "gmail":
      return resolve(msg`Reads new emails and brings only the ones that need you.`);
    case "tasks":
      return resolve(msg`New tasks for you, deadlines today, late tasks and status changes.`);
    case "unconnected":
      return resolve(
        msg`Saved by another version and not running. Ask in the chat to set it up, or delete it.`,
      );
    case "webhook":
      return resolve(
        msg`New orders, forms or alerts from a site. Tell the assistant in the chat which address to watch.`,
      );
    case "morning":
      return resolve(msg`Today's calendar, emails that need you, workers and the night.`);
    case "workers":
      return resolve(msg`Tells you when a worker finishes, waits, fails or stalls.`);
    case "page":
      return resolve(msg`Watches a web page for a change.`);
    case "always":
      return resolve(msg`The assistant runs it every time, without a check.`);
  }
}

/** JOCA-V2: para onde vão as novidades de uma rotina. */
export function rotuloDaEntrega(
  delivery: JocaRoutineDelivery,
  resolve: MessageResolver = mSource,
): string {
  switch (delivery) {
    case "chat":
      return resolve(msg`The assistant's chat`);
    case "notice":
      return resolve(msg`Notices`);
    case "both":
      return resolve(msg`Both`);
  }
}

/** JOCA-V2: as rotinas feitas pelo servidor (presets) ainda desligadas, prontas a ligar. */
export function rotinasProntas(
  routines: ReadonlyArray<JocaRoutineSummary>,
): ReadonlyArray<JocaRoutineSummary> {
  return routines.filter((routine) => routine.preset !== null && !routine.enabled);
}

/** Whether this app may show notifications, as last read from Android. */
export type PermissaoDosAvisos = "aLer" | "permitida" | "porPedir" | "recusada";

/**
 * What a screen does about that permission: "pedir" offers to ask Android, "explicar" says how to allow
 * it by hand once it was refused (`pedida`: refused just now, though Android may let the app ask again).
 */
export function passoDosAvisos(
  android: boolean,
  permissao: PermissaoDosAvisos,
  pedida: boolean,
): "aLer" | "pedir" | "explicar" | "nenhum" {
  if (!android || permissao === "permitida") return "nenhum";
  if (permissao === "aLer") return "aLer";
  return pedida || permissao === "recusada" ? "explicar" : "pedir";
}

/**
 * Whether to open the notices step for someone who connected outside the first-run guide. Once only,
 * from the home screen, and never for someone who refused (`passo` is then "explicar").
 */
export function convidarParaOsAvisos({
  ligado,
  passo,
  convidado,
  noInicio,
}: {
  readonly ligado: boolean;
  readonly passo: ReturnType<typeof passoDosAvisos>;
  readonly convidado: boolean;
  readonly noInicio: boolean;
}): boolean {
  return ligado && noInicio && !convidado && passo === "pedir";
}

/**
 * What the first-run guide shows. "espera": connected, with nothing to ask (yet): it never offers to
 * connect again.
 */
export function ecraDasBoasVindas(
  ligado: boolean,
  passo: ReturnType<typeof passoDosAvisos>,
): "ligar" | "avisos" | "espera" {
  if (!ligado) return "ligar";
  return passo === "pedir" || passo === "explicar" ? "avisos" : "espera";
}

/** What this phone or a server said about delivery with the app closed; "espera": no answer yet. */
export type Entrega = "chega" | "falta" | "espera";

/** What the notices screens can truthfully say. "chegam" only once a computer confirmed it. */
export function estadoDosAvisos({
  android,
  permissao,
  entrega,
}: {
  readonly android: boolean;
  readonly permissao: PermissaoDosAvisos;
  readonly entrega: ReadonlyMap<string, Entrega>;
}): "semPermissao" | "semAparelho" | "semConta" | "aEspera" | "chegam" {
  if (!android) return "semAparelho";
  if (permissao === "porPedir" || permissao === "recusada") return "semPermissao";
  if (entrega.get("aparelho") === "falta") return "semAparelho";
  const computadores = [...entrega].flatMap(([quem, dito]) => (quem === "aparelho" ? [] : [dito]));
  if (computadores.includes("falta")) return "semConta";
  return permissao === "aLer" || computadores.length === 0 || computadores.includes("espera")
    ? "aEspera"
    : "chegam";
}
