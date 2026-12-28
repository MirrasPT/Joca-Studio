// JOCA: ROT — o que a ferramenta `joca_routines` faz. Em acesso total faz logo; nos outros modos
// propor só cria o cartão do dono, e nada muda antes de ele aprovar. Guardar uma credencial gasta
// o `secretRef`: o modelo nunca vê o valor, e a resposta só diz qual ficou guardada.
import {
  type AssistantId,
  OrchestratorMcpFailure,
  type JocaRoutineDraft,
  type JocaRoutineError,
  type JocaRoutinesSnapshot,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import * as McpInvocationContext from "../../../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../../../mcp/McpToolAccess.ts";
import { loadCaller } from "../../../mcp/threadAccess.ts";
import { assistenteQueChama, JocaRoutinesToolkit } from "./ferramenta.ts";
import * as JocaRotinas from "./JocaRotinas.ts";

const SO_NUM_ASSISTENTE = new OrchestratorMcpFailure({
  code: "capability_denied",
  message:
    "Routines and alarms live in an assistant: joca_routines works only in its permanent chat, not in other chats, subagents or routines.",
});
const SEM_SERVICO = new OrchestratorMcpFailure({
  code: "orchestration_error",
  message: "JOCA's routines are not available on this server.",
});
const SEMPRE = { kind: "always" } as const;
// JOCA: TAREFAS
const semMarca = ({ porLigar: _, ...draft }: JocaRoutineDraft & { readonly porLigar?: true }) =>
  draft as JocaRoutineDraft;
const invalido = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });
const falha = (error: JocaRoutineError) =>
  error.reason === "invalid" || error.reason === "not-found"
    ? invalido(error.detail)
    : new OrchestratorMcpFailure({ code: "orchestration_error", message: error.detail });

const doDono = (snapshot: JocaRoutinesSnapshot, dono: AssistantId | undefined) =>
  snapshot.routines.filter((routine) => routine.assistantId === dono);

// JOCA: JOCA-V2 — what `list`, `set_enabled` and `set_delivery` answer.
const resumoDaLista = (snapshot: JocaRoutinesSnapshot, dono: AssistantId | undefined) => ({
  routines: doDono(snapshot, dono).map((routine) => ({
    id: routine.id,
    name: routine.name,
    enabled: routine.enabled,
    check: routine.check,
    delivery: routine.delivery,
    nextRunAt: routine.nextRunAt,
    lastOutcome: routine.lastOutcome?.summary ?? null,
  })),
});

export const layer = McpToolAccess.toLayer(
  JocaRoutinesToolkit,
  Effect.gen(function* () {
    const rotinas = yield* Effect.serviceOption(JocaRotinas.JocaRotinas);
    const exigir = Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const chamador = assistenteQueChama(scope);
      if (chamador === null || scope.thread === undefined) return yield* SO_NUM_ASSISTENTE;
      if (Option.isNone(rotinas)) return yield* SEM_SERVICO;
      return { servico: rotinas.value, threadId: scope.thread.threadId, dono: chamador.id };
    });
    return {
      joca_routines: McpToolAccess.either(
        (input) => input.action === "list",
        McpToolAccess.reads(() =>
          Effect.gen(function* () {
            const { servico, dono } = yield* exigir;
            return resumoDaLista(yield* servico.listar.pipe(Effect.mapError(falha)), dono);
          }),
        ),
        McpToolAccess.writes((input) =>
          Effect.gen(function* () {
            const { servico, threadId, dono } = yield* exigir;
            if (input.action === "save_credential") {
              if (input.credential === undefined || input.secretRef === undefined) {
                return yield* invalido("save_credential needs `credential` and `secretRef`.");
              }
              if (input.credential === "email" && input.user === undefined) {
                return yield* invalido("The email credential needs `user`, the email address.");
              }
              return yield* servico
                .guardarCredencialDeRef({
                  name: input.credential,
                  secretRef: input.secretRef,
                  user: input.user,
                  assistantId: dono,
                  threadId,
                })
                .pipe(Effect.mapError(falha));
            }
            if (input.routineId !== undefined) {
              const minhas = doDono(yield* servico.listar.pipe(Effect.mapError(falha)), dono);
              if (!minhas.some((routine) => routine.id === input.routineId)) {
                return yield* invalido("Unknown routineId. Call list first.");
              }
            }
            // JOCA: JOCA-V2 — the owner asked in this chat: pause, resume or redirect at once.
            if (input.action === "set_enabled" || input.action === "set_delivery") {
              if (input.routineId === undefined) {
                return yield* invalido(`${input.action} needs \`routineId\`. Call list first.`);
              }
              const id = input.routineId;
              if (input.action === "set_enabled" && input.enabled === true) {
                const cartao = yield* servico.pedirParaLigar(id).pipe(Effect.mapError(falha));
                if (cartao !== null) return { status: "waiting_owner" as const, ...cartao };
              }
              const mudanca =
                input.action === "set_enabled"
                  ? input.enabled === undefined
                    ? null
                    : servico.ligar(id, input.enabled)
                  : input.delivery === undefined
                    ? null
                    : servico.mudarEntrega(id, input.delivery);
              if (mudanca === null) {
                return yield* invalido(
                  input.action === "set_enabled"
                    ? "set_enabled needs `enabled`."
                    : "set_delivery needs `delivery`.",
                );
              }
              return resumoDaLista(
                yield* mudanca.pipe(
                  Effect.mapError((error) =>
                    error.reason === "not-found"
                      ? invalido("Unknown routineId. Call list first.")
                      : falha(error),
                  ),
                ),
                dono,
              );
            }
            const marcar = (draft: JocaRoutineDraft, assistantId: AssistantId) =>
              servico.criarAlarme({ draft, assistantId, threadId }).pipe(
                Effect.mapError(falha),
                Effect.map(({ id, runAt, rings }) => ({
                  status: "alarm_set" as const,
                  routineId: id,
                  runAt,
                  rings,
                })),
              );
            if (input.action === "set_alarm") {
              if (dono === undefined) return yield* SO_NUM_ASSISTENTE;
              if (
                input.text === undefined ||
                (input.at === undefined) === (input.inMinutes === undefined)
              ) {
                return yield* invalido("set_alarm needs `text`, and either `at` or `inMinutes`.");
              }
              const runAt =
                input.at ??
                DateTime.formatIso(
                  DateTime.add(yield* DateTime.now, { minutes: input.inMinutes! }),
                );
              return yield* marcar(
                {
                  name: input.text.split("\n", 1)[0]!.trim().slice(0, 80).trim(),
                  instructions: input.text,
                  schedule: { type: "once", runAt },
                  check: { kind: "always" },
                },
                dono,
              );
            }
            const operation = input.operation;
            if (operation === undefined) return yield* invalido("propose needs `operation`.");
            if (operation !== "create" && input.routineId === undefined) {
              return yield* invalido(`${operation} needs \`routineId\`.`);
            }
            if (operation !== "delete" && input.routine === undefined) {
              return yield* invalido(`${operation} needs \`routine\`.`);
            }
            const before =
              input.routineId === undefined || operation === "create"
                ? null
                : yield* servico
                    .rascunhoAtual(input.routineId)
                    .pipe(
                      Effect.mapError((error) =>
                        error.reason === "not-found"
                          ? invalido("Unknown routineId. Call list first.")
                          : falha(error),
                      ),
                    );
            // JOCA: TAREFAS — its `check` is a stand-in: a change has to give the real one.
            if (before?.porLigar && operation === "update" && input.routine?.check === undefined) {
              return yield* invalido(
                "This routine waits for a connection. Give it a new `check`, or delete it.",
              );
            }
            const antes = before === null ? null : semMarca(before);
            const mudado = { ...antes, ...input.routine };
            const { name, instructions, schedule } = mudado;
            if (
              operation !== "delete" &&
              (name === undefined || instructions === undefined || schedule === undefined)
            ) {
              return yield* invalido("A new routine needs `name`, `instructions` and `schedule`.");
            }
            const draft =
              name === undefined || instructions === undefined || schedule === undefined
                ? null
                : { ...mudado, name, instructions, schedule, check: mudado.check ?? SEMPRE };
            if (operation === "create" && dono !== undefined && draft?.schedule.type === "once") {
              return yield* marcar(draft, dono);
            }
            const pedido = {
              proposal: {
                operation,
                routineId: operation === "create" ? null : (input.routineId ?? null),
                draft: operation === "delete" ? null : draft,
                before: antes,
                threadId,
              },
              assistantId: dono,
            };
            // In Full access the chat is asked nothing: that is what the person chose for it.
            const { limits } = yield* loadCaller();
            if (limits.runtimeMode === "full-access") {
              const routineId = yield* servico.aplicar(pedido).pipe(Effect.mapError(falha));
              return { status: "done" as const, operation, routineId, name: name ?? routineId };
            }
            yield* servico.propor(pedido).pipe(Effect.mapError(falha));
            return { status: "waiting_owner" as const };
          }),
        ),
      ),
    };
  }),
);
