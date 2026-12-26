import {
  JocaRoutineError,
  type JocaRoutineMissed,
  type JocaRoutineMissedDecideInput,
  type JocaRoutineMissedDecideResult,
  type ScheduledTask,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";

import * as ScheduledTaskService from "../../../scheduledTasks/ScheduledTaskService.ts";
import * as ServerSettings from "../../../serverSettings.ts";
import { forkParked } from "../../../serverActivation.ts";
import { registarDecisor } from "../../avisos/decisores.ts";
import * as JocaAvisos from "./avisos/JocaAvisos.ts";
import { fusoDaPessoa } from "./hora.ts";
import type { AvisoNovo } from "./tipos.ts";

const TITULO_MAX = 120;

const partes = (em: string, fuso: DateTime.TimeZone) => {
  const { day, month, hour, minute } = DateTime.toParts(
    DateTime.setZone(DateTime.makeUnsafe(em), fuso),
  );
  const hora = minute === 0 ? `${hour}h` : `${hour}h${String(minute).padStart(2, "0")}`;
  return { hora, dia: `${day}/${String(month).padStart(2, "0")} às ${hora}` };
};

/** The question about what did not run, in the person's clock. The name gives way to the question. */
export const avisoDaFalhada = (
  task: Pick<ScheduledTask, "id" | "title" | "schedule" | "lastRunError">,
  falhada: Omit<JocaRoutineMissed, "taskId">,
  fuso: DateTime.TimeZone,
): AvisoNovo => {
  const alarme = task.schedule.type === "once";
  const primeira = partes(falhada.firstDueAt, fuso);
  const ultima = partes(falhada.lastDueAt, fuso);
  const antes = `${alarme ? "O alarme" : "A rotina"} das ${ultima.hora}, `;
  const depois = `, não ${alarme ? "tocou" : "correu"}. Correr agora?`;
  const nome = task.title.slice(0, TITULO_MAX - antes.length - depois.length);
  return {
    chave: `missed:${task.id}`,
    kind: "needsYou",
    title: `${antes}${nome}${depois}`,
    body: [
      falhada.missedCount === 1
        ? `Devia ter ${alarme ? "tocado" : "corrido"} a ${ultima.dia}.`
        : `Falhou ${falhada.missedCount} vezes, de ${primeira.dia} a ${ultima.dia}. Se disseres que sim, corre uma vez só.`,
      falhada.stillOpen === "hourly-limit"
        ? "Disseste que sim, mas já chegou ao limite de corridas por hora. Responde outra vez mais tarde, ou sobe o limite na rotina."
        : falhada.stillOpen === "failed"
          ? "Disseste que sim, mas não conseguiu começar. Podes tentar outra vez."
          : task.lastRunError === ScheduledTaskService.EVERYTHING_STOPPED
            ? "Estava tudo parado a essa hora."
            : "O computador estava desligado, a dormir ou com a app fechada.",
    ].join(" "),
    urgent: false,
    source: { type: "routine", routineId: task.id, routineName: task.title },
    assistantId: falhada.assistantId,
    action: { type: "missed", taskId: task.id, firstDueAt: falhada.firstDueAt },
  };
};

export class JocaRotinasFalhadas extends Context.Service<
  JocaRotinasFalhadas,
  {
    readonly decidir: (
      input: JocaRoutineMissedDecideInput & { readonly by: string },
    ) => Effect.Effect<JocaRoutineMissedDecideResult, JocaRoutineError>;
    /** Brings the notices in line with what is still waiting for an answer. */
    readonly varrer: () => Effect.Effect<void>;
  }
>()("t3/joca/assistente/rotinas/falhadas/JocaRotinasFalhadas") {}

const make = Effect.gen(function* () {
  const scheduledTasks = yield* ScheduledTaskService.ScheduledTaskService;
  const avisos = yield* JocaAvisos.JocaAvisos;
  const settings = yield* Effect.serviceOption(ServerSettings.ServerSettingsService);

  const decidir: JocaRotinasFalhadas["Service"]["decidir"] = Effect.fn(
    "JocaRotinasFalhadas.decidir",
  )(function* (input) {
    const resultado = yield* scheduledTasks
      .decideMissedRun(input)
      .pipe(
        Effect.mapError((error) => new JocaRoutineError({ reason: "io", detail: error.message })),
      );
    if (resultado.status !== "already-decided" && resultado.status !== "still-open") {
      const status = input.decision === "run" ? ("approved" as const) : ("declined" as const);
      // The sweep closes it too, so a notice already gone is not a problem here.
      yield* avisos
        .atualizar(`missed:${input.taskId}`, (aviso) =>
          aviso.status === "open" ? { ...aviso, status } : aviso,
        )
        .pipe(Effect.ignore);
    }
    return resultado;
  });

  const perguntar = Effect.fn("JocaRotinasFalhadas.perguntar")(function* (
    tasks: ReadonlyArray<ScheduledTask>,
  ) {
    const falhadas = yield* scheduledTasks.missedRuns();
    const abertos = (yield* avisos.abertosComPedido()).filter(
      (aviso) => aviso.action?.type === "missed",
    );
    const { zona: fuso } = fusoDaPessoa(
      Option.isNone(settings)
        ? null
        : yield* settings.value.getSettings.pipe(Effect.orElseSucceed(() => null)),
    );
    const vivas = new Set<string>();
    for (const falhada of falhadas) {
      const task = tasks.find((item) => item.id === falhada.taskId);
      if (task === undefined) continue;
      const novo = avisoDaFalhada(task, falhada, fuso);
      const id = `missed:${task.id}`;
      vivas.add(id);
      const aberto = abertos.find((aviso) => aviso.id === id);
      if (aberto === undefined) yield* avisos.criar(novo);
      // Missed again: the same question, now with more in it, and no second notification.
      else if (aberto.body !== novo.body || aberto.title !== novo.title) {
        yield* avisos.atualizar(id, (aviso) => ({
          ...aviso,
          title: novo.title,
          body: novo.body,
          action: novo.action,
        }));
      }
    }
    for (const aviso of abertos) {
      if (!vivas.has(aviso.id)) {
        yield* avisos.atualizar(aviso.id, (atual) => ({ ...atual, status: "seen" }));
      }
    }
  });

  /**
   * One notice per streak. The notice itself remembers the streak: a good run marks it as expired,
   * so the next failure is news again.
   */
  const avisarFalhas = Effect.fn("JocaRotinasFalhadas.avisarFalhas")(function* (
    tasks: ReadonlyArray<ScheduledTask>,
  ) {
    const acabadas = tasks.filter(
      (task) => task.assistantId !== undefined && task.lastRunInProgress !== true,
    );
    if (acabadas.length === 0) return;
    const todos = yield* avisos.todos;
    for (const task of acabadas) {
      const deste = todos.find(
        (aviso) => aviso.id.startsWith(`failed:${task.id}:`) && aviso.status !== "expired",
      );
      if (task.lastRunStatus === "succeeded" && deste !== undefined) {
        yield* avisos.atualizar(deste.id, (aviso) => ({ ...aviso, status: "expired" }));
      }
      if (
        task.lastRunStatus !== "failed" ||
        task.lastRunError === ScheduledTaskService.EVERYTHING_STOPPED ||
        deste !== undefined
      ) {
        continue;
      }
      const alarme = task.schedule.type === "once";
      yield* avisos.criar({
        chave: `failed:${task.id}:${task.lastRunAt ?? ""}`,
        kind: "done",
        title: `${alarme ? "O alarme" : "A rotina"} «${task.title.slice(0, 90)}» falhou`,
        body: [
          task.lastRunError ?? "",
          alarme
            ? "Continua na lista: podes corrê-lo de novo ou apagá-lo."
            : "Volta a tentar à hora marcada. Se continuar a falhar, não te aviso outra vez.",
        ].join("\n\n"),
        urgent: false,
        source: { type: "routine", routineId: task.id, routineName: task.title },
        assistantId: task.assistantId,
        projectId: task.projectId,
        ...(task.threadId === null
          ? {}
          : { target: { environmentId: null, threadId: task.threadId } }),
      });
    }
  });

  const varrer = Effect.fn("JocaRotinasFalhadas.varrer")(
    function* () {
      const { tasks } = yield* scheduledTasks.list();
      yield* perguntar(tasks);
      yield* avisarFalhas(tasks);
    },
    Effect.catch((cause) =>
      Effect.logWarning("Could not look at the routines that did not run", { cause }),
    ),
  );

  yield* Effect.acquireRelease(
    Effect.sync(() =>
      registarDecisor("missed", ({ aviso, decision }) =>
        aviso.action?.type === "missed"
          ? decidir({
              taskId: aviso.action.taskId,
              firstDueAt: aviso.action.firstDueAt,
              decision: decision === "approve" ? "run" : "dismiss",
              by: "user",
            }).pipe(
              Effect.flatMap(({ status, notRun }) =>
                status === "still-open"
                  ? // The notice stays open and says why.
                    Effect.fail(
                      new JocaRoutineError({ reason: "conflict", detail: notRun ?? status }),
                    )
                  : status === "already-decided"
                    ? Effect.fail(
                        new JocaRoutineError({
                          reason: "conflict",
                          detail: "This was already answered on another device.",
                        }),
                      )
                    : Effect.void,
              ),
            )
          : Effect.void,
      ),
    ),
    (retirar) => Effect.sync(retirar),
  );
  // The list comes first and then after each change, which is when something can have been missed.
  yield* forkParked(
    Stream.runForEach(scheduledTasks.subscribeList(), () => varrer()).pipe(
      Effect.catch((cause) => Effect.logWarning("Stopped following the routines", { cause })),
    ),
  );

  return JocaRotinasFalhadas.of({ decidir, varrer });
});

export const layer = Layer.effect(JocaRotinasFalhadas, make);
