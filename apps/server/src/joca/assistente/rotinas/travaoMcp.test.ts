// JOCA: ROT — a routine acts through the T3 tools like any other chat, and an assistant schedules
// only through `joca_routines`.
import { assert, it } from "@effect/vitest";
import {
  AssistantId,
  EnvironmentId,
  ProviderInstanceId,
  ScheduledTaskId,
  ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import * as McpInvocationContext from "../../../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../../../mcp/McpToolAccess.ts";
import { liveThreadShell } from "../../../mcp/McpToolAccess.testkit.ts";
import * as OrchestratorMcpService from "../../../mcp/OrchestratorMcpService.ts";
import * as PreviewAutomationBroker from "../../../mcp/PreviewAutomationBroker.ts";
import * as ThreadMetadataMcpService from "../../../mcp/ThreadMetadataMcpService.ts";
import * as OrchestratorHandlers from "../../../mcp/toolkits/orchestrator/handlers.ts";
import { OrchestratorToolkit } from "../../../mcp/toolkits/orchestrator/tools.ts";
import * as PreviewHandlers from "../../../mcp/toolkits/preview/handlers.ts";
import { PreviewStandardToolkit } from "../../../mcp/toolkits/preview/tools.ts";
import * as ThreadManagement from "../../../orchestration-v2/ThreadManagementService.ts";
import * as PeerForwarding from "../../../peer/PeerForwarding.ts";
import * as PeerLinkRequests from "../../../peer/PeerLinkRequests.ts";
import * as PeerLinks from "../../../peer/PeerLinks.ts";
import * as RemoteDelegation from "../../../peer/RemoteDelegation.ts";
import { JocaMemoryToolkit } from "../memoria/ferramenta.ts";
import * as JocaMemoryHandlers from "../memoria/ferramentaHandlers.ts";
import * as JocaMemoria from "../memoria/JocaMemoria.ts";

const threadId = ThreadId.make("thread:rotina");
const outroId = ThreadId.make("thread:outro");

type Extra = Pick<McpInvocationContext.McpInvocationScope, "joca" | "jocaRotina" | "assistant">;

const scope = (extra: Extra) =>
  Layer.succeed(McpInvocationContext.McpInvocationContext, {
    environmentId: EnvironmentId.make("environment:joca"),
    requestNamespace: "provider:rotina",
    thread: {
      threadId,
      providerSessionId: "provider:rotina",
      providerInstanceId: ProviderInstanceId.make("codex"),
    },
    client: undefined,
    capabilities: new Set(["orchestration" as const, "preview" as const]),
    issuedAt: 0,
    ...extra,
  });

const chamadas: Array<string> = [];
/** The call got to the service, and nothing more of it runs here. */
const chegou = (nome: string) =>
  Effect.sync(() => {
    chamadas.push(nome);
  }).pipe(Effect.andThen(Effect.die(`${nome} ran`)));
const servicos = Layer.mergeAll(
  Layer.mock(ThreadManagement.ThreadManagementService)({
    getThreadShell: (id) =>
      Effect.succeed(liveThreadShell(id, { runtimeMode: "approval-required" })),
  }),
  Layer.mock(OrchestratorMcpService.OrchestratorMcpService)({
    listThreads: () =>
      Effect.sync(() => {
        chamadas.push("listThreads");
        return {
          projectId: null,
          currentThreadId: threadId,
          threads: [],
          nextCursor: null,
          total: 0,
        };
      }),
    sendToThread: () => chegou("sendToThread"),
    scheduleTask: () => Effect.die("scheduleTask ran"),
    deleteScheduledTask: ({ assistant }) =>
      assistant === undefined
        ? Effect.succeed({ scheduledTaskId: ScheduledTaskId.make("task-1"), deleted: true })
        : Effect.die("deleteScheduledTask ran"),
  }),
  Layer.mock(ThreadMetadataMcpService.ThreadMetadataMcpService)({}),
  Layer.mock(PeerForwarding.PeerForwarding)({}),
  Layer.mock(PeerLinkRequests.PeerLinkRequests)({}),
  Layer.mock(PeerLinks.PeerLinks)({}),
  Layer.mock(RemoteDelegation.RemoteDelegation)({}),
  Layer.mock(PreviewAutomationBroker.PreviewAutomationBroker)({
    invoke: () => chegou("invoke"),
  }),
  Layer.mock(JocaMemoria.JocaMemoria)({
    aplicar: () => Effect.die("aplicar ran"),
  }),
);

const ultimo = <A, E, R>(
  stream: Effect.Effect<Stream.Stream<{ readonly result: A }, E, R>, E, R>,
) =>
  stream.pipe(
    Stream.unwrap,
    Stream.runCollect,
    Effect.map((parts) => parts.at(-1)?.result as unknown),
    // Tools that may forward to a linked environment raise the refusal instead of returning it.
    Effect.catch((error) => Effect.succeed({ raised: String(error) })),
    Effect.catchDefect((defect) => Effect.succeed({ defect: String(defect) })),
  );

const correr = (extra: Extra, rotina: boolean) =>
  Effect.gen(function* () {
    const orquestrador = yield* OrchestratorToolkit;
    const preview = yield* PreviewStandardToolkit;
    const memoria = yield* JocaMemoryToolkit;
    const agendar = yield* ultimo(
      orquestrador.handle("schedule_task", {
        prompt: "Vê a página",
        schedule: { type: "interval", everyMs: 3_600_000 },
      } as never),
    );
    const apagar = yield* ultimo(
      orquestrador.handle("delete_scheduled_task", { scheduledTaskId: "task-1" } as never),
    );
    if (!rotina) return { agendar, apagar };
    return {
      agendar,
      apagar,
      enviar: yield* ultimo(
        orquestrador.handle("t3_thread_send", { threadId: outroId, message: "olá" } as never),
      ),
      listar: yield* ultimo(orquestrador.handle("t3_thread_list", {} as never)),
      agir: yield* ultimo(
        preview.handle("preview_act", { action: "press", key: "Enter" } as never),
      ),
      lembrar: yield* ultimo(
        memoria.handle("joca_memory", {
          scope: "global",
          operations: [{ action: "add", content: "Tem um gato" }],
        }),
      ),
    };
  }).pipe(
    Effect.provide(
      Layer.mergeAll(
        McpToolAccess.HandlersLayer.layer(OrchestratorHandlers.layer),
        McpToolAccess.HandlersLayer.layer(PreviewHandlers.layerStandard),
        McpToolAccess.HandlersLayer.layer(JocaMemoryHandlers.layer),
      ).pipe(Layer.provideMerge(Layer.mergeAll(servicos, scope(extra)))),
    ),
  );

const recusado = (resultado: unknown, mensagem: string) => {
  if ("raised" in (resultado as object)) {
    assert.include((resultado as { raised: string }).raised, `OrchestratorMcpFailure: ${mensagem}`);
    return;
  }
  assert.deepInclude(resultado as object, { code: "capability_denied" });
  assert.include((resultado as { message: string }).message, mensagem);
};

it.effect("a routine writes to a chat and uses the browser without being stopped", () =>
  Effect.gen(function* () {
    chamadas.length = 0;
    const resultado = yield* correr({ joca: true, jocaRotina: true }, true);
    assert.deepInclude(resultado.listar as object, { total: 0 });
    assert.deepStrictEqual(chamadas, ["sendToThread", "listThreads", "invoke"]);
    recusado(resultado.lembrar, "The memory is only for chats");
    recusado(resultado.agendar, "An assistant schedules through joca_routines");
    recusado(resultado.apagar, "An assistant schedules through joca_routines");
  }),
);

it.effect("an assistant schedules only through joca_routines", () =>
  Effect.gen(function* () {
    const id = AssistantId.make("ana");
    for (const extra of [
      { joca: true },
      { assistant: { id, environmentId: null, role: "main" } },
      { assistant: { id, environmentId: null, role: "bot" } },
    ] satisfies ReadonlyArray<Extra>) {
      const resultado = yield* correr(extra, false);
      recusado(resultado.agendar, "An assistant schedules through joca_routines");
      recusado(resultado.apagar, "An assistant schedules through joca_routines");
    }
  }),
);

it.effect("a chat cannot have a routine of its own", () =>
  Effect.gen(function* () {
    const resultado = yield* correr({}, false);
    recusado(resultado.agendar, "Routines live in an assistant");
  }),
);
