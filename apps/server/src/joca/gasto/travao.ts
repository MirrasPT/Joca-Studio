import {
  CommandId,
  type JocaRoutineSpikeMetric,
  type ScheduledTaskId,
  type ThreadId,
} from "@t3tools/contracts";
import { microsToMinorUnits } from "@t3tools/shared/jocaGasto";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import * as ThreadManagementService from "../../orchestration-v2/ThreadManagementService.ts";
import * as ScheduledTaskService from "../../scheduledTasks/ScheduledTaskService.ts";
import * as ServerSettings from "../../serverSettings.ts";
import * as JocaRotinas from "../assistente/rotinas/JocaRotinas.ts";
import { botsVivos } from "../bots/consulta.ts";
import { evaluateRoutineAnomaly, expectedRunsPerHour, type RoutineDay } from "./anomalia.ts";
import { dayReader, fusoDaPessoa } from "./dias.ts";
import * as Fila from "./fila.ts";
import { linguaDaPessoa, motivoDaParagem, oQueParou } from "./frases.ts";
import type * as Origem from "./origem.ts";

const QUARTER_SECONDS = 15 * 60;

type OrigemDe = Effect.Success<typeof Origem.make>;

/** Turns off a routine that does much more than it should, and asks the person about it. */
export const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const settingsService = yield* ServerSettings.ServerSettingsService;
  const scheduledTasks = yield* ScheduledTaskService.ScheduledTaskService;
  const rotinas = yield* JocaRotinas.JocaRotinas;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const random = yield* SecureRandom.SecureRandom;
  const tirarDaFila = yield* Fila.make;

  /** The chats where a routine's work may be going on. */
  const chatsDa = Effect.fnUntraced(function* (
    routineId: ScheduledTaskId,
    chat: ThreadId | null,
    since: string,
  ) {
    const rows = yield* sql<{ thread_id: ThreadId }>`
      SELECT DISTINCT thread_id FROM joca_usage_records
      WHERE routine_id = ${routineId} AND thread_id IS NOT NULL AND occurred_at >= ${since}
    `;
    const seen = new Set(rows.map((row) => row.thread_id));
    if (chat !== null) seen.add(chat);
    // A bot that has not reported anything yet is only known by who launched it.
    for (let launchers = [...seen]; launchers.length > 0;) {
      const bots = yield* botsVivos(sql, { lancadores: launchers, arquivados: false });
      launchers = bots.flatMap(({ threadId }) => (seen.has(threadId) ? [] : [threadId]));
      for (const threadId of launchers) seen.add(threadId);
    }
    return [...seen];
  });

  /** The run in progress in a chat, when it works for this routine. */
  const corridaDa = Effect.fnUntraced(function* (
    threadId: ThreadId,
    routineId: ScheduledTaskId,
    origemDe: OrigemDe,
  ) {
    const shell = yield* threads.getThreadShell(threadId);
    if (shell === null || shell.activeRunId === null) return null;
    const { routine, root } = yield* origemDe(threadId, shell.activeRunId);
    if (routine?.id !== routineId) return null;
    // The routine's own run may also work in a bot's chat.
    const bot = shell.bot !== undefined && root?.id !== shell.activeRunId;
    return { runId: shell.activeRunId, bot };
  });

  /** Stops the run in progress and the bots it launched, and tells how many of each. */
  const pararTrabalho = Effect.fn("JocaGastoTravao.pararTrabalho")(function* (
    routineId: ScheduledTaskId,
    chat: ThreadId | null,
    since: string,
    origemDe: OrigemDe,
  ) {
    const parados = { corridas: 0, bots: 0 };
    for (const threadId of yield* chatsDa(routineId, chat, since)) {
      yield* Effect.gen(function* () {
        // Out of the queue first: once the run stops, the next in line starts at once.
        yield* tirarDaFila(threadId, routineId);
        const corrida = yield* corridaDa(threadId, routineId, origemDe);
        if (corrida === null) return;
        yield* threads.dispatch({
          type: "run.interrupt",
          commandId: CommandId.make(
            `joca-gasto:parar:${yield* random.uuidV4().pipe(Effect.orDie)}`,
          ),
          threadId,
          runId: corrida.runId,
        });
        parados[corrida.bot ? "bots" : "corridas"] += 1;
      }).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Could not stop work of a stopped routine", { threadId, cause }),
        ),
      );
    }
    return parados;
  });

  const verificar = Effect.fn("JocaGastoTravao.verificar")(function* (
    routineId: ScheduledTaskId,
    origemDe: OrigemDe,
  ) {
    const task = (yield* scheduledTasks.list()).tasks.find((item) => item.id === routineId);
    if (task === undefined) return;
    const settings = yield* settingsService.getSettings;
    const now = yield* DateTime.now;
    const ago = (duration: Duration.Input) =>
      DateTime.formatIso(DateTime.subtractDuration(now, duration));
    const dayOf = dayReader(fusoDaPessoa(settings));

    // Every time zone's day starts on a quarter of an hour, so the sums can be by quarter.
    const rows = yield* sql<{ quarter: number; micros: number; tokens: number }>`
      SELECT
        CAST(strftime('%s', occurred_at) AS INTEGER) / ${sql.literal(String(QUARTER_SECONDS))} AS quarter,
        SUM(CASE WHEN currency = 'USD' THEN amount_micros ELSE 0 END) AS micros,
        SUM(
          MAX(0, COALESCE(input_tokens, 0) - COALESCE(cached_input_tokens, 0))
            + COALESCE(output_tokens, 0)
        ) AS tokens
      FROM joca_usage_records
      WHERE routine_id = ${routineId} AND occurred_at >= ${ago("30 days")}
      GROUP BY quarter
    `;
    const days = new Map<string, { micros: number; tokens: number }>();
    for (const row of rows) {
      const day = dayOf(row.quarter * QUARTER_SECONDS * 1000);
      const total = days.get(day) ?? { micros: 0, tokens: 0 };
      days.set(day, { micros: total.micros + row.micros, tokens: total.tokens + row.tokens });
    }
    const today = dayOf(DateTime.toEpochMillis(now));
    const toDay = ({ micros, tokens }: { micros: number; tokens: number }): RoutineDay => ({
      costCents: microsToMinorUnits(BigInt(micros)),
      tokens,
    });

    // Its helpers and bots carry the run they work for, so each run counts once.
    const [hour] = yield* sql<{ runs: number }>`
      SELECT COUNT(DISTINCT run_id) AS runs FROM joca_usage_records
      WHERE routine_id = ${routineId} AND occurred_at > ${ago("1 hour")}
    `;
    const accepted = yield* sql<{ metric: JocaRoutineSpikeMetric; level: number }>`
      SELECT metric, MAX(observed_value) AS level FROM joca_routine_suspensions
      WHERE routine_id = ${routineId} AND (accepted_at IS NOT NULL OR ${task.enabled ? 0 : 1})
      GROUP BY metric
    `;

    const anomaly = evaluateRoutineAnomaly({
      today: toDay(days.get(today) ?? { micros: 0, tokens: 0 }),
      priorDays: [...days].filter(([day]) => day < today).map(([, total]) => toDay(total)),
      runsInLastHour: hour?.runs ?? 0,
      expectedPerHour: expectedRunsPerHour(task.schedule),
      accepted: Object.fromEntries(accepted.map(({ metric, level }) => [metric, level])),
    });
    if (anomaly === null) return;
    // Off, it only still works when someone runs it by hand, and that run is measured too: it gets
    // the room a Yes would have given over the level that stopped it.
    if (!task.enabled) {
      const emCurso = yield* Effect.forEach(
        yield* chatsDa(routineId, task.threadId, ago("1 day")),
        (threadId) => corridaDa(threadId, routineId, origemDe),
      );
      if (emCurso.every((corrida) => corrida === null)) return;
    }

    const suspendedAt = DateTime.formatIso(now);
    const lingua = linguaDaPessoa(settings);
    // Before it goes off, so that nothing but the person's Yes can turn it on from then on.
    yield* sql`
      INSERT INTO joca_routine_suspensions (
        routine_id, routine_name, suspended_at, reason, metric, observed_value, baseline_value
      ) VALUES (
        ${routineId}, ${task.title}, ${suspendedAt}, ${anomaly.reason},
        ${anomaly.metric}, ${anomaly.observedValue}, ${anomaly.baselineValue}
      )
    `;
    yield* rotinas
      .suspender({
        id: routineId,
        motivo: motivoDaParagem(lingua, anomaly),
        parar: pararTrabalho(routineId, task.threadId, ago("1 day"), origemDe).pipe(
          Effect.map((parados) => oQueParou(lingua, parados)),
          Effect.catchCause((cause) =>
            Effect.logWarning("Could not stop a stopped routine's work", { cause }).pipe(
              Effect.as(""),
            ),
          ),
        ),
      })
      .pipe(
        Effect.tapError(
          () =>
            sql`
              DELETE FROM joca_routine_suspensions
              WHERE routine_id = ${routineId} AND suspended_at = ${suspendedAt}
            `,
        ),
      );
  });

  return { verificar };
});
