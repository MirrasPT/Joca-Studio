// JOCA: MEM
import { expect, it } from "@effect/vitest";
import {
  EnvironmentId,
  JocaMemoryError,
  type JocaMemoryScope,
  type JocaMemorySnapshot,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";

import * as McpInvocationContext from "../../../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../../../mcp/McpToolAccess.ts";
import { liveThreadShell } from "../../../mcp/McpToolAccess.testkit.ts";
import * as ThreadManagement from "../../../orchestration-v2/ThreadManagementService.ts";
import { JocaMemoryToolkit } from "./ferramenta.ts";
import * as JocaMemoryHandlers from "./ferramentaHandlers.ts";
import * as JocaMemoria from "./JocaMemoria.ts";

const threadId = ThreadId.make("thread:joca");
const snapshot: JocaMemorySnapshot = {
  files: [
    { target: "owner", entries: [{ text: "Mora no Porto", blocked: null }], used: 13, limit: 2200 },
  ],
  pending: [],
  review: null,
};
const cheio = new JocaMemoryError({
  reason: "full",
  target: "owner",
  detail: "The global memory would hold 2300 of 2200 characters.",
  entries: ["Mora no Porto", "[BLOQUEADA: segredo]"],
  needed: 100,
});

const ambitos: ReadonlyArray<JocaMemoryScope> = [
  { type: "global" },
  { type: "project", projectId: ProjectId.make("project:loja") },
];

const run = (
  opcoes: {
    readonly falhar?: boolean;
    readonly subagent?: boolean;
    readonly soPropoe?: boolean;
    readonly filaEstragada?: boolean;
    readonly scope?: "global" | "assistant";
  } = {},
) =>
  Effect.gen(function* () {
    const chamadas = yield* Ref.make(0);
    const dependencies = Layer.mergeAll(
      Layer.succeed(McpInvocationContext.McpInvocationContext, {
        environmentId: EnvironmentId.make("environment:joca"),
        requestNamespace: "provider:joca",
        thread: {
          threadId,
          providerSessionId: "provider:joca",
          providerInstanceId: ProviderInstanceId.make("codex"),
          ...(opcoes.subagent ? { subagent: true } : {}),
        },
        client: undefined,
        capabilities: new Set(["orchestration" as const]),
        issuedAt: 0,
      }),
      Layer.mock(ThreadManagement.ThreadManagementService)({
        getThreadShell: () => Effect.succeed(liveThreadShell(threadId)),
      }),
      Layer.mock(JocaMemoria.JocaMemoria)({
        ambitosDoFio: () => Effect.succeed({ ambitos, soPropoe: opcoes.soPropoe ?? false }),
        lerAmbito: () => Effect.succeed(snapshot),
        proporPendentes: (propostas) =>
          opcoes.filaEstragada
            ? Effect.fail(new JocaMemoryError({ reason: "io", detail: "The queue is damaged." }))
            : Effect.succeed(propostas.length),
        aplicar: () =>
          Ref.update(chamadas, (n) => n + 1).pipe(
            Effect.andThen(opcoes.falhar ? Effect.fail(cheio) : Effect.succeed(snapshot)),
          ),
      }),
    );
    const resultados = yield* Effect.gen(function* () {
      const toolkit = yield* JocaMemoryToolkit;
      const call = () =>
        toolkit
          .handle("joca_memory", {
            scope: opcoes.scope ?? "global",
            operations: [{ action: "add", content: "Tem um gato" }],
          })
          .pipe(
            Stream.unwrap,
            Stream.runCollect,
            Effect.map((parts) => parts.at(-1)?.result),
          );
      return [yield* call(), yield* call(), yield* call(), yield* call()];
    }).pipe(
      Effect.provide(
        McpToolAccess.HandlersLayer.layer(JocaMemoryHandlers.layer).pipe(
          Layer.provideMerge(dependencies),
        ),
      ),
    );
    return { resultados, chamadas: yield* Ref.get(chamadas) };
  });

it.effect("refuses subagents", () =>
  Effect.gen(function* () {
    const { resultados, chamadas } = yield* run({ subagent: true });
    expect(resultados[0]).toMatchObject({
      code: "capability_denied",
      message: "The memory is only for chats, not subagents.",
    });
    expect(chamadas).toBe(0);
  }),
);

it.effect("applies the batch to a memory of the calling chat, and to no other", () =>
  Effect.gen(function* () {
    const { resultados } = yield* run();
    expect(resultados[0]).toEqual({ scope: "global", used: 13, limit: 2200, entryCount: 1 });
    const semAssistente = yield* run({ scope: "assistant" });
    expect(semAssistente.resultados[0]).toMatchObject({
      code: "invalid_request",
      message: "This chat has no assistant; save it as `global` or `project`.",
    });
    expect(semAssistente.chamadas).toBe(0);
  }),
);

it.effect("queues what a bot or a routine wants to save", () =>
  Effect.gen(function* () {
    const { resultados, chamadas } = yield* run({ soPropoe: true });
    expect(resultados[0]).toMatchObject({ scope: "global", waitingForApproval: 1 });
    expect(chamadas).toBe(0);
  }),
);

it.effect("says why a change could not wait for the person", () =>
  Effect.gen(function* () {
    const { resultados } = yield* run({ soPropoe: true, filaEstragada: true });
    expect(resultados[0]).toMatchObject({
      code: "orchestration_error",
      message: "The changes could not wait for the person's yes. The queue is damaged.",
    });
  }),
);

it.effect("reports a full memory with its entries, then stops after three failures", () =>
  Effect.gen(function* () {
    const { resultados, chamadas } = yield* run({ falhar: true });
    expect(resultados[0]).toMatchObject({ code: "invalid_request" });
    expect((resultados[0] as { message: string }).message).toContain("1. Mora no Porto");
    expect((resultados[0] as { message: string }).message).toContain("100 characters");
    expect((resultados[0] as { message: string }).message).toContain("2. [BLOQUEADA: segredo]");
    expect(resultados[3]).toMatchObject({
      code: "capability_denied",
      message:
        "Memory calls stopped for this turn after 3 failures. Do not retry: answer the person now; they can edit memory in Joca Studio.",
    });
    expect(chamadas).toBe(3);
  }),
);
