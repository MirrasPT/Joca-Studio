// JOCA: ROT
import { assert, it } from "@effect/vitest";
import {
  AssistantId,
  EnvironmentId,
  JocaRoutineError,
  type JocaRoutineDraft,
  type JocaRoutineProposal,
  type JocaRoutineSummary,
  ProviderInstanceId,
  type RuntimeMode,
  ScheduledTaskId,
  SecretRef,
  ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as McpInvocationContext from "../../../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../../../mcp/McpToolAccess.ts";
import { liveThreadShell } from "../../../mcp/McpToolAccess.testkit.ts";
import * as ThreadManagement from "../../../orchestration-v2/ThreadManagementService.ts";
import { JocaRoutinesToolkit } from "./ferramenta.ts";
import * as JocaRoutinesHandlers from "./ferramentaHandlers.ts";
import * as JocaRotinas from "./JocaRotinas.ts";

const CHAVE = "sk-TESTE-123";
const threadId = ThreadId.make("thread:joca");
const draft = {
  name: "Página",
  instructions: "Avisa-me quando aparecer «esgotado».",
  schedule: { type: "interval" as const, everyMs: 3_600_000 },
  check: { kind: "page" as const, url: "https://exemplo.test" },
};

const resumo = (id: string, assistantId?: AssistantId): JocaRoutineSummary => ({
  id: ScheduledTaskId.make(id),
  name: id,
  enabled: true,
  preset: null,
  check: "always",
  delivery: "chat",
  schedule: { type: "interval", everyMs: 3_600_000 },
  nextRunAt: null,
  lastRunAt: null,
  lastRunStatus: "never",
  lastOutcome: null,
  blocked: null,
  threadId: null,
  ...(assistantId === undefined ? {} : { assistantId }),
});
const ana = AssistantId.make("ana");
const rui = AssistantId.make("rui");

// JOCA: JOCA-V2
const snapshot = {
  routines: [resumo("task-1"), resumo("da-ana", ana), resumo("do-rui", rui)],
  decision: { chosen: "plan" as const, effective: "plan" as const },
  credentials: {
    jev: false,
    openai: false,
    gemini: false,
    email: false,
    calendar: false,
    firebase: false,
  },
  push: { devices: 0 },
  timeZone: "UTC",
};

const chamar = (
  scope: Pick<McpInvocationContext.McpInvocationScope, "joca" | "jocaRotina" | "assistant"> & {
    readonly subagent?: boolean;
  },
  params: Record<string, unknown>,
  runtimeMode: RuntimeMode = "approval-required",
) =>
  Effect.gen(function* () {
    const propostas: Array<JocaRoutineProposal> = [];
    const feitas: Array<JocaRoutineProposal> = [];
    const donos: Array<AssistantId | undefined> = [];
    const alarmes: Array<AssistantId> = [];
    const marcados: Array<JocaRoutineDraft> = [];
    const credenciais: Array<string> = [];
    // JOCA: JOCA-V2
    const mudancas: Array<string> = [];
    const dependencies = Layer.mergeAll(
      Layer.succeed(McpInvocationContext.McpInvocationContext, {
        environmentId: EnvironmentId.make("environment:joca"),
        requestNamespace: "provider:joca",
        thread: {
          threadId,
          providerSessionId: "provider:joca",
          providerInstanceId: ProviderInstanceId.make("codex"),
          ...(scope.subagent ? { subagent: true } : {}),
        },
        client: undefined,
        capabilities: new Set(["orchestration" as const]),
        issuedAt: 0,
        ...(scope.joca === undefined ? {} : { joca: scope.joca }),
        ...(scope.jocaRotina === undefined ? {} : { jocaRotina: scope.jocaRotina }),
        ...(scope.assistant === undefined ? {} : { assistant: scope.assistant }),
      }),
      Layer.mock(ThreadManagement.ThreadManagementService)({
        getThreadShell: () => Effect.succeed(liveThreadShell(threadId, { runtimeMode })),
      }),
      Layer.mock(JocaRotinas.JocaRotinas)({
        aplicar: ({ proposal }) =>
          Effect.sync(() => {
            feitas.push(proposal);
            return proposal.routineId ?? ScheduledTaskId.make("nova");
          }),
        propor: ({ proposal, assistantId }) =>
          Effect.sync(() => {
            propostas.push(proposal);
            donos.push(assistantId);
            return { noticeId: "aviso-1" };
          }),
        criarAlarme: ({ assistantId, draft: alarme }) =>
          Effect.sync(() => {
            alarmes.push(assistantId);
            marcados.push(alarme);
            const runAt = alarme.schedule.type === "once" ? alarme.schedule.runAt : "";
            return { id: ScheduledTaskId.make("alarme-1"), runAt, rings: "às 06:00" };
          }),
        rascunhoAtual: (id) =>
          id === "task-1"
            ? Effect.succeed(draft)
            : Effect.fail(new JocaRoutineError({ reason: "not-found", detail: "missing" })),
        guardarCredencialDeRef: (input) =>
          Effect.sync(() => {
            credenciais.push(input.name);
            return { saved: input.name };
          }),
        // JOCA: JOCA-V2
        mudarEntrega: (id, delivery) =>
          id === "task-1"
            ? Effect.sync(() => {
                mudancas.push(`delivery:${delivery}`);
                return snapshot;
              })
            : Effect.fail(new JocaRoutineError({ reason: "not-found", detail: "missing" })),
        // JOCA: JOCA-V2
        ligar: (_id, enabled) =>
          Effect.sync(() => {
            mudancas.push(`enabled:${enabled}`);
            return snapshot;
          }),
        listar: Effect.succeed(snapshot),
      }),
    );
    const resultado = yield* Effect.gen(function* () {
      const toolkit = yield* JocaRoutinesToolkit;
      return yield* toolkit.handle("joca_routines", params as never).pipe(
        Stream.unwrap,
        Stream.runCollect,
        Effect.map((parts) => parts.at(-1)?.result),
      );
    }).pipe(
      Effect.provide(
        McpToolAccess.HandlersLayer.layer(JocaRoutinesHandlers.layer).pipe(
          Layer.provideMerge(dependencies),
        ),
      ),
    );
    return { resultado, propostas, feitas, donos, alarmes, marcados, credenciais, mudancas };
  });

it.effect("in full access a routine is made, changed or deleted at once, with no card", () =>
  Effect.gen(function* () {
    const routineId = ScheduledTaskId.make("task-1");
    for (const [params, resposta] of [
      [
        { operation: "create", routine: draft },
        { routineId: ScheduledTaskId.make("nova"), name: draft.name },
      ],
      [
        { operation: "update", routineId, routine: { name: "Página nova" } },
        { routineId, name: "Página nova" },
      ],
      [
        { operation: "delete", routineId },
        { routineId, name: draft.name },
      ],
    ] as const) {
      const pedido = { action: "propose", ...params };
      const total = yield* chamar({ joca: true }, pedido, "full-access");
      assert.deepStrictEqual(total.resultado, {
        status: "done",
        operation: params.operation,
        ...resposta,
      });
      assert.deepStrictEqual([total.propostas.length, total.feitas.length], [0, 1]);
      for (const modo of ["approval-required", "auto-accept-edits", "auto"] as const) {
        const pede = yield* chamar({ joca: true }, pedido, modo);
        assert.deepStrictEqual(pede.resultado, { status: "waiting_owner" });
        assert.deepStrictEqual([pede.propostas.length, pede.feitas.length], [1, 0]);
      }
    }
  }),
);

it.effect("proposes without touching any task and waits for the owner", () =>
  Effect.gen(function* () {
    const { resultado, propostas } = yield* chamar(
      { joca: true },
      { action: "propose", operation: "create", routine: draft },
    );
    assert.deepStrictEqual(resultado, { status: "waiting_owner" });
    assert.deepStrictEqual(propostas, [
      { operation: "create", routineId: null, draft, before: null, threadId },
    ]);
  }),
);

it.effect("shows the current routine on an update card and refuses an unknown one", () =>
  Effect.gen(function* () {
    const certo = yield* chamar(
      { joca: true },
      {
        action: "propose",
        operation: "update",
        routineId: ScheduledTaskId.make("task-1"),
        routine: { ...draft, name: "Página nova" },
      },
    );
    assert.deepStrictEqual(certo.propostas[0]?.before, draft);
    const errado = yield* chamar(
      { joca: true },
      { action: "propose", operation: "delete", routineId: ScheduledTaskId.make("task-9") },
    );
    assert.deepInclude(errado.resultado as object, { code: "invalid_request" });
    assert.strictEqual(errado.propostas.length, 0);
  }),
);

it.effect("saves a credential and answers only which one", () =>
  Effect.gen(function* () {
    const { resultado } = yield* chamar(
      { joca: true },
      { action: "save_credential", credential: "openai", secretRef: SecretRef.make("ref-1") },
    );
    assert.deepStrictEqual(resultado, { saved: "openai" });
    assert.notInclude(JSON.stringify(resultado), CHAVE);
    const semUser = yield* chamar(
      { joca: true },
      { action: "save_credential", credential: "email", secretRef: SecretRef.make("ref-2") },
    );
    assert.deepInclude(semUser.resultado as object, { code: "invalid_request" });
    assert.strictEqual(semUser.credenciais.length, 0);
  }),
);

it.effect("refuses routine runs and subagents", () =>
  Effect.gen(function* () {
    for (const scope of [{ joca: true, jocaRotina: true }, { subagent: true }]) {
      for (const params of [
        { action: "list" as const },
        { action: "propose" as const, operation: "create" as const, routine: draft },
      ]) {
        const { resultado, propostas } = yield* chamar(scope, params);
        assert.deepInclude(resultado as object, { code: "capability_denied" });
        assert.strictEqual(propostas.length, 0);
      }
    }
  }),
);

// JOCA: JOCA-V2
it.effect("pauses or redirects a routine at once when the owner asks, with no card", () =>
  Effect.gen(function* () {
    const id = ScheduledTaskId.make("task-1");
    const entrega = yield* chamar(
      { joca: true },
      { action: "set_delivery", routineId: id, delivery: "both" },
    );
    assert.deepStrictEqual(
      (entrega.resultado as typeof snapshot).routines.map((routine) => routine.id),
      [ScheduledTaskId.make("task-1")],
    );
    assert.deepStrictEqual(entrega.mudancas, ["delivery:both"]);
    assert.strictEqual(entrega.propostas.length, 0);
    const pausa = yield* chamar(
      { joca: true },
      { action: "set_enabled", routineId: id, enabled: false },
    );
    assert.deepStrictEqual(pausa.mudancas, ["enabled:false"]);
    const semValor = yield* chamar({ joca: true }, { action: "set_enabled", routineId: id });
    assert.deepInclude(semValor.resultado as object, { code: "invalid_request" });
    assert.strictEqual(semValor.mudancas.length, 0);
    const desconhecida = yield* chamar(
      { joca: true },
      { action: "set_delivery", routineId: ScheduledTaskId.make("task-9"), delivery: "chat" },
    );
    assert.deepInclude(desconhecida.resultado as object, { code: "invalid_request" });
    const fora = yield* chamar(
      { subagent: true },
      { action: "set_enabled", routineId: id, enabled: false },
    );
    assert.deepInclude(fora.resultado as object, { code: "capability_denied" });
    assert.strictEqual(fora.mudancas.length, 0);
    const outroChat = yield* chamar({}, { action: "set_enabled", routineId: id, enabled: true });
    assert.deepInclude(outroChat.resultado as object, { code: "capability_denied" });
    assert.strictEqual(outroChat.mudancas.length, 0);
  }),
);

const daAna = { assistant: { id: ana, environmentId: null, role: "main" as const } };

it.effect("an assistant reaches only its own routines", () =>
  Effect.gen(function* () {
    const { resultado } = yield* chamar(daAna, { action: "list" });
    assert.deepStrictEqual(
      (resultado as typeof snapshot).routines.map((routine) => routine.id),
      [ScheduledTaskId.make("da-ana")],
    );
    for (const alheia of ["do-rui", "task-1"]) {
      for (const params of [
        { action: "set_enabled", enabled: false },
        { action: "propose", operation: "delete" },
      ]) {
        const tentativa = yield* chamar(daAna, {
          ...params,
          routineId: ScheduledTaskId.make(alheia),
        });
        assert.deepInclude(tentativa.resultado as object, { code: "invalid_request" });
        assert.strictEqual(tentativa.mudancas.length + tentativa.propostas.length, 0);
      }
    }
    const nova = yield* chamar(daAna, { action: "propose", operation: "create", routine: draft });
    assert.deepStrictEqual(nova.donos, [ana]);
    for (const role of ["bot", "routine", "other"] as const) {
      const semPapel = yield* chamar(
        { assistant: { ...daAna.assistant, role } },
        { action: "propose", operation: "create", routine: draft },
      );
      assert.deepInclude(semPapel.resultado as object, { code: "capability_denied" });
    }
    const porLer = yield* chamar(
      { joca: true, assistant: { ...daAna.assistant, id: null } },
      { action: "list" },
    );
    assert.deepInclude(porLer.resultado as object, { code: "capability_denied" });
  }),
);

it.effect("«remind me in 3 minutes» needs neither the date nor a routine's fields", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(Date.parse("2026-12-24T06:00:00Z"));
    const daqui = yield* chamar(daAna, { action: "set_alarm", text: "Bebe água", inMinutes: 3 });
    const runAt = "2026-12-24T06:03:00.000Z";
    assert.deepInclude(daqui.resultado as object, { status: "alarm_set", runAt });
    assert.deepStrictEqual(daqui.marcados, [
      {
        name: "Bebe água",
        instructions: "Bebe água",
        schedule: { type: "once", runAt },
        check: { kind: "always" },
      },
    ]);
    const semHora = yield* chamar(daAna, { action: "set_alarm", text: "Bebe água" });
    assert.deepInclude(semHora.resultado as object, { code: "invalid_request" });
    assert.strictEqual(semHora.marcados.length, 0);
  }),
);

it.effect("a change asked for by talking keeps the rest of the routine", () =>
  Effect.gen(function* () {
    const { propostas } = yield* chamar(
      { joca: true },
      {
        action: "propose",
        operation: "update",
        routineId: ScheduledTaskId.make("task-1"),
        routine: { schedule: { type: "fixed_time", timeOfDay: "18:00" } },
      },
    );
    assert.deepStrictEqual(propostas[0]?.draft, {
      ...draft,
      schedule: { type: "fixed_time", timeOfDay: "18:00" },
    });
  }),
);

it.effect("sets an alarm at once, and still asks before a routine", () =>
  Effect.gen(function* () {
    const runAt = "2026-12-24T06:00:00+00:00";
    const alarme = yield* chamar(daAna, {
      action: "propose",
      operation: "create",
      routine: { ...draft, check: { kind: "always" }, schedule: { type: "once", runAt } },
    });
    assert.deepStrictEqual(alarme.resultado, {
      status: "alarm_set",
      routineId: ScheduledTaskId.make("alarme-1"),
      runAt,
      rings: "às 06:00",
    });
    assert.deepStrictEqual([alarme.alarmes, alarme.propostas], [[ana], []]);
    const rotina = yield* chamar(daAna, { action: "propose", operation: "create", routine: draft });
    assert.deepInclude(rotina.resultado as object, { status: "waiting_owner" });
    assert.strictEqual(rotina.alarmes.length, 0);
  }),
);

// JOCA: JOCA-V2
it.effect("accepts a Gmail routine delivered to JOCA's chat", () =>
  Effect.gen(function* () {
    const routine = {
      ...draft,
      name: "Gmail Trabalho",
      schedule: { type: "interval" as const, everyMs: 900_000 },
      check: { kind: "gmail" as const, account: "trabalho" as const, query: "from:cliente" },
      delivery: "chat" as const,
    };
    const { resultado, propostas } = yield* chamar(
      { joca: true },
      { action: "propose", operation: "create", routine },
    );
    assert.deepStrictEqual(resultado, { status: "waiting_owner" });
    assert.deepStrictEqual(propostas[0]?.draft, routine);
  }),
);
