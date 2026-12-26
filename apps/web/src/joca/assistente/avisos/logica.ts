// Joca Studio — ROT: rótulos e contas dos avisos e rotinas do JOCA (puros, testáveis sem o GT).
import type {
  JocaCredentialName,
  JocaDecisionProvider,
  JocaNoticesSnapshot,
  JocaRoutineCheckKind,
  JocaRoutineDelivery,
  JocaRoutineSchedule,
  JocaRoutineSummary,
  ScheduledTaskSchedule,
} from "@t3tools/contracts";
import { getLocale, msg, mSource } from "gt-react";

import type { MessageResolver } from "../../../i18n/messages";

/** O que está por ver: o servidor conta todos, também os que não cabem nos 100 da lista. */
export function contarPorVer(snapshot: JocaNoticesSnapshot | null): number {
  return snapshot?.openCount ?? 0;
}

function diaDaSemana(day: number, locale: string, timeZone: string): string {
  // 2024-01-07 foi um domingo; ao meio-dia UTC é o mesmo dia em qualquer fuso.
  return new Intl.DateTimeFormat(locale, { weekday: "short", timeZone }).format(
    new Date(Date.UTC(2024, 0, 7 + day, 12)),
  );
}

/** Data e hora curtas no fuso dado; um valor ilegível fica como veio (Lei 3). */
export function formatarQuando(
  iso: string,
  timeZone?: string,
  locale: string = getLocale(),
): string {
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return iso;
  try {
    return new Intl.DateTimeFormat(locale, {
      dateStyle: "short",
      timeStyle: "short",
      ...(timeZone ? { timeZone } : {}),
    }).format(new Date(time));
  } catch {
    return new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short" }).format(
      new Date(time),
    );
  }
}

/** O horário de uma rotina; as horas fixas são as do fuso do servidor (`timeZone`). */
export function descreverHorario(
  schedule: JocaRoutineSchedule | ScheduledTaskSchedule,
  timeZone: string,
  resolve: MessageResolver = mSource,
  locale: string = getLocale(),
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
        .toSorted((a, b) => a - b);
      if (days.length === 0 || days.length === 7) {
        return resolve(msg`Every day at ${{ time }}`);
      }
      let nomes: string;
      try {
        nomes = days.map((day) => diaDaSemana(day, locale, timeZone)).join(", ");
      } catch {
        nomes = days.map((day) => diaDaSemana(day, locale, "UTC")).join(", ");
      }
      return resolve(msg`${{ days: nomes }} at ${{ time }}`);
    }
    case "webhook":
      return resolve(msg`On webhook`);
  }
}

/** As rotinas ligadas e com corrida marcada, da mais próxima para a mais distante. */
export function proximasCorridas(
  routines: ReadonlyArray<JocaRoutineSummary>,
): ReadonlyArray<JocaRoutineSummary & { readonly nextRunAt: string }> {
  return routines
    .filter(
      (routine): routine is JocaRoutineSummary & { readonly nextRunAt: string } =>
        routine.enabled &&
        routine.nextRunAt !== null &&
        Number.isFinite(Date.parse(routine.nextRunAt)),
    )
    .toSorted((a, b) => Date.parse(a.nextRunAt) - Date.parse(b.nextRunAt));
}

export function etiquetaDoBloqueio(
  blocked: JocaRoutineSummary["blocked"],
  resolve: MessageResolver = mSource,
): string | null {
  switch (blocked) {
    case "missing-credential":
      return resolve(msg`Missing credential`);
    // Only an older server answers this.
    case "not-read-only":
      return resolve(msg`Not read-only: it won't run until it asks for approval again.`);
    case "stopped":
      return resolve(msg`Stopped: its end condition was met.`);
    case null:
      return null;
  }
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

/**
 * JOCA-V2: as rotinas feitas pelo servidor (presets) ainda desligadas ficam «prontas a ligar»;
 * as outras são a lista de sempre.
 */
export function separarRotinas(routines: ReadonlyArray<JocaRoutineSummary>): {
  readonly prontas: ReadonlyArray<JocaRoutineSummary>;
  readonly outras: ReadonlyArray<JocaRoutineSummary>;
} {
  const pronta = (routine: JocaRoutineSummary) => routine.preset !== null && !routine.enabled;
  return {
    prontas: routines.filter(pronta),
    outras: routines.filter((routine) => !pronta(routine)),
  };
}

export type ResultadoDoTeste = {
  readonly estado: "fired" | "nothing" | "failed" | "skipped" | "noResult";
  readonly resumo: string | null;
};

// Os resumos que a porta do servidor escreve quando não há nada a entregar
// (apps/server/src/joca/assistente/rotinas/porta.ts). Um resumo novo conta como «disparou».
const SEM_NOVIDADES = new Set(["nada novo", "nada a dizer", "0 pontos"]);
const SALTADA = new Set(["JOCA ocupado", "limite por hora"]);

/**
 * JOCA-V2: «Testar agora» corre a rotina e compara o último resultado antes e depois. Sem um
 * resultado novo, a corrida não chegou à porta (por exemplo, o JOCA vive noutra máquina).
 */
export function resultadoDoTeste(
  antes: JocaRoutineSummary | undefined,
  depois: JocaRoutineSummary | undefined,
): ResultadoDoTeste {
  const outcome = depois?.lastOutcome ?? null;
  if (outcome === null || outcome.at === antes?.lastOutcome?.at) {
    return { estado: "noResult", resumo: null };
  }
  const resumo = outcome.summary;
  if (resumo.startsWith("falhou") || resumo === "falta a credencial") {
    return { estado: "failed", resumo };
  }
  if (SALTADA.has(resumo)) return { estado: "skipped", resumo };
  if (outcome.layer !== "joca" && (SEM_NOVIDADES.has(resumo) || /^0 de \d+ /.test(resumo))) {
    return { estado: "nothing", resumo };
  }
  return { estado: "fired", resumo };
}

export function rotuloDoModelo(
  provider: JocaDecisionProvider,
  resolve: MessageResolver = mSource,
): string {
  switch (provider) {
    case "plan":
      return resolve(msg`Your plan's model`);
    case "jev":
      // oxlint-disable-next-line t3code/no-untranslated-copy -- product name
      return "Jev";
    case "openai":
      return "OpenAI";
    case "gemini":
      // oxlint-disable-next-line t3code/no-untranslated-copy -- product name
      return "Gemini";
  }
}

export function rotuloDaCredencial(
  name: JocaCredentialName,
  resolve: MessageResolver = mSource,
): string {
  switch (name) {
    case "jev":
    case "openai":
    case "gemini":
      return rotuloDoModelo(name, resolve);
    case "email":
      return resolve(msg`Email`);
    case "calendar":
      return resolve(msg`Calendar`);
    case "firebase":
      // oxlint-disable-next-line t3code/no-untranslated-copy -- product name
      return "Firebase";
  }
}
