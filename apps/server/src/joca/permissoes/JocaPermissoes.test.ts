import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  type AssistantId,
  EnvironmentId,
  type JocaPermissionPeerInput,
  type OrchestrationV2ThreadShell,
  OrchestratorMcpFailure,
  ProjectId,
  ProviderInstanceId,
  RunId,
  ThreadId,
  WS_METHODS,
} from "@t3tools/contracts";
import { McpSchema, McpServer, Tool, Toolkit } from "effect/ai";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import { HttpClient } from "effect/http";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import * as ServerConfig from "../../config.ts";
import * as ServerEnvironment from "../../environment/ServerEnvironment.ts";
import * as McpHttpServer from "../../mcp/McpHttpServer.ts";
import * as McpInvocationContext from "../../mcp/McpInvocationContext.ts";
import { liveThreadShell } from "../../mcp/McpToolAccess.testkit.ts";
import * as McpToolAccess from "../../mcp/McpToolAccess.ts";
import * as ThreadManagementService from "../../orchestration-v2/ThreadManagementService.ts";
import * as Sqlite from "../../persistence/Sqlite.ts";
import * as ProjectService from "../../project/ProjectService.ts";
import * as ScheduledTaskService from "../../scheduledTasks/ScheduledTaskService.ts";
import * as ServerSettings from "../../serverSettings.ts";
import * as JocaRegisto from "../assistente/reg/registo/JocaRegisto.ts";
import { hookDasRegrasDoJoca } from "../assistente/reg/regras/claude.ts";
import * as JocaRegras from "../assistente/reg/regras/JocaRegras.ts";
import { layerTravao } from "../assistente/reg/regras/travaoRegisto.ts";
import type { PedidoAoTravao } from "../assistente/reg/tipos.ts";
import * as JocaAvisos from "../assistente/rotinas/avisos/JocaAvisos.ts";
import * as JocaAssistentes from "../assistentes/JocaAssistentes.ts";
import { comAssistenteDeTeste, comFioDeTeste } from "../assistentes/testkit.ts";
import * as JocaPermissoes from "./JocaPermissoes.ts";
import { politicaDosAssistentes } from "./politica.ts";
import * as PoliticaLayer from "./politicaLayer.ts";
import { handlers } from "./rpc.ts";

const loja = ProjectId.make("project:loja");
const by = "session-1";

const claude = (threadId: ThreadId, ferramenta: string, argumentos: unknown): PedidoAoTravao => ({
  threadId,
  superficie: "claude",
  ferramenta,
  argumentos,
});

const montar = () => {
  const parados: Array<ThreadId> = [];
  /** Chats whose held messages were sent. */
  const soltos: Array<ThreadId> = [];
  const aoSoltar = Deferred.makeUnsafe<void>();
  const aCorrer: Array<ThreadId> = [];
  const shell = (id: ThreadId): OrchestrationV2ThreadShell => ({
    ...liveThreadShell(id),
    activeRunId: aCorrer.includes(id) ? RunId.make(`run:${id}`) : null,
  });
  const chats: Pick<
    ThreadManagementService.ThreadManagementService["Service"],
    "getThreadShell" | "getThreadRecords" | "getShellSnapshot" | "dispatch"
  > = {
    getThreadShell: (id) => Effect.succeed(shell(id)),
    getThreadRecords: () => Effect.succeed({ runs: [] } as never),
    getShellSnapshot: () => Effect.succeed({ threads: aCorrer.map(shell) } as never),
    dispatch: (command) =>
      Effect.sync(() => {
        if (command.type === "run.interrupt") parados.push(command.threadId);
        if (command.type === "queue.resume") {
          soltos.push(command.threadId);
          Deferred.doneUnsafe(aoSoltar, Effect.void);
        }
        return {} as never;
      }),
  };
  const comBase = <A, E, R>(
    body: (
      /** A second service over the same database: what a restart of the server leaves. */
      reiniciar: Effect.Effect<
        JocaPermissoes.JocaPermissoes["Service"],
        never,
        SqlClient.SqlClient | Scope.Scope
      >,
    ) => Effect.Effect<A, E, R>,
  ) =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const baseDir = yield* fileSystem.makeTempDirectoryScoped({ prefix: "joca-permissoes-" });
      const apoio = Layer.mergeAll(JocaAvisos.layer, JocaRegisto.layer).pipe(
        Layer.provideMerge(
          Layer.mergeAll(
            ServerSettings.layerTest({
              jocaApiKeys: [
                {
                  id: "loja",
                  label: "Loja",
                  variable: "LOJA_API_KEY",
                  enabled: true,
                  last4: "1234",
                  connectedAt: "2026-12-01T10:00:00.000Z",
                },
              ],
            }),
            ServerSecretStore.layer,
            // No Firebase account in the empty folder, so no notice is ever pushed.
            Layer.succeed(
              HttpClient.HttpClient,
              HttpClient.make(() => Effect.die("no HTTP here")),
            ),
            Layer.succeed(ThreadManagementService.ThreadManagementService, chats as never),
            Layer.succeed(ServerEnvironment.ServerEnvironmentIdentity, {
              getEnvironmentId: Effect.succeed(EnvironmentId.make("env-dev")),
            }),
          ),
        ),
        Layer.provideMerge(
          Layer.merge(SecureRandom.layerWebCrypto, ServerConfig.layerTest(baseDir, baseDir)),
        ),
      );
      const servico = JocaPermissoes.layer.pipe(
        Layer.provideMerge(JocaAssistentes.layer),
        Layer.provideMerge(apoio),
      );
      const reiniciar = Layer.build(Layer.fresh(servico)).pipe(
        Effect.map((contexto) => Context.get(contexto, JocaPermissoes.JocaPermissoes)),
        Effect.provide(NodeServices.layer),
        Effect.orDie,
      );
      return yield* body(reiniciar).pipe(
        Effect.provide(servico.pipe(Layer.provideMerge(Sqlite.layerMemory))),
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));
  return { parados, soltos, aoSoltar, aCorrer, comBase };
};

const comDois = Effect.gen(function* () {
  yield* TestClock.setTime(Date.parse("2026-12-20T12:00:00.000Z"));
  return {
    permissoes: yield* JocaPermissoes.JocaPermissoes,
    a: yield* comAssistenteDeTeste("a", { name: "Bia" }),
    b: yield* comAssistenteDeTeste("b", { name: "Curador" }),
  };
});

const tag = (avaliacao: JocaPermissoes.Avaliacao) => avaliacao._tag;

const comBot = (assistantId: AssistantId) =>
  comFioDeTeste({
    threadId: ThreadId.make("thread:bot"),
    projectId: loja,
    bot: {
      launcher: { environmentId: null, threadId: ThreadId.make("thread:lancador") },
      assistantId,
      assistantEnvironmentId: null,
      launchedAt: "2026-12-01T09:00:00.000Z",
      promotedAt: null,
      promotedBy: null,
    },
  });

/** The chat a routine of the assistant is running in now. */
const comRotina = Effect.fnUntraced(function* (assistantId: AssistantId) {
  const sql = yield* SqlClient.SqlClient;
  const rotina = yield* comFioDeTeste({ threadId: ThreadId.make("rotina"), projectId: loja });
  yield* sql`PRAGMA foreign_keys = OFF`;
  const colunas = yield* sql<{ name: string; type: string; notnull: number; dflt: unknown }>`
    SELECT name, type, "notnull", dflt_value AS dflt FROM pragma_table_info('scheduled_tasks')
  `;
  yield* sql`INSERT INTO scheduled_tasks ${sql.insert({
    ...Object.fromEntries(
      colunas
        .filter((coluna) => coluna.notnull === 1 && coluna.dflt === null)
        .map((coluna) => [coluna.name, coluna.type === "INTEGER" ? 1 : "{}"]),
    ),
    task_id: "task-1",
    thread_id: rotina,
    assistant_id: assistantId,
  } as never)}`;
  // The chat is the routine's because of what started its turn, not of the task naming it.
  yield* sql`
    INSERT INTO orchestration_v2_projection_messages (
      message_id, thread_id, role, streaming, created_at, updated_at, payload_json
    ) VALUES ('mensagem', ${rotina}, 'user', 0, '2026-12-01', '2026-12-01',
      '{"id":"mensagem","createdBy":"user","scheduledTaskId":"task-1"}')
  `;
  yield* sql`
    INSERT INTO orchestration_v2_projection_runs (
      run_id, thread_id, ordinal, provider, status, requested_at, payload_json
    ) VALUES ('run', ${rotina}, 1, 'claudeAgent', 'running', '2026-12-01',
      '{"userMessageId":"mensagem"}')
  `;
  const assistentes = yield* JocaAssistentes.JocaAssistentes;
  assert.include(yield* assistentes.autoridadeDoFio(rotina), { papel: "routine" });
  return rotina;
});

/** One call of a tool through the server's own `/mcp`, as `threadId`. */
const chamarNoMcp = (threadId: ThreadId, name: "pull_request_merge" | "joca_vault_signin") => {
  const Ferramenta = Tool.make(name, {
    parameters: Schema.Struct({ site: Schema.String }),
    success: Schema.Struct({ feito: Schema.Boolean }),
    failure: OrchestratorMcpFailure,
    failureMode: "return",
    dependencies: [McpInvocationContext.McpInvocationContext],
  });
  const ferramentas = Toolkit.make(Ferramenta);
  const fazer = McpToolAccess.reads(() => Effect.succeed({ feito: true }));
  const quemChama: McpInvocationContext.McpInvocationScope = {
    environmentId: EnvironmentId.make("env-dev"),
    requestNamespace: threadId,
    thread: {
      threadId,
      providerSessionId: "sessao",
      providerInstanceId: ProviderInstanceId.make("codex"),
    },
    client: undefined,
    capabilities: new Set(),
    issuedAt: 0,
  };
  const cliente = { name: "teste", version: "1" };
  return McpServer.McpServer.pipe(
    Effect.flatMap((server) =>
      server.callTool({ name, arguments: { site: "https://exemplo.pt/entrar" } }),
    ),
    Effect.map(({ isError }) => isError !== true),
    Effect.provideService(McpInvocationContext.McpInvocationContext, quemChama),
    Effect.provideService(
      McpSchema.McpServerClient,
      McpSchema.McpServerClient.of({
        clientId: 1,
        protocolVersion: "2025-06-18",
        clientCapabilities: {},
        clientInfo: cliente,
        initializePayload: {
          protocolVersion: "2025-06-18",
          capabilities: {},
          clientInfo: cliente,
        },
        getClient: Effect.die("unused"),
      }),
    ),
    Effect.provide(
      McpHttpServer.toolkitRegistration(
        ferramentas,
        McpToolAccess.toLayer(ferramentas, {
          pull_request_merge: fazer,
          joca_vault_signin: fazer,
        } as never),
      ).pipe(Layer.provideMerge(McpHttpServer.layerInProcessMcpServer)),
    ),
  );
};

it.effect("in any chat, nothing but the vault is asked about before a tool runs", () => {
  const { comBase } = montar();
  return comBase(() =>
    Effect.gen(function* () {
      const { a } = yield* comDois;
      yield* Layer.build(
        layerTravao.pipe(
          Layer.provide(JocaRegras.layer),
          Layer.provide(
            Layer.succeed(ProjectService.ProjectService, {
              getByWorkspaceRoot: () => Effect.succeedNone,
            } as never),
          ),
        ),
      );
      const avisos = yield* JocaAvisos.JocaAvisos;
      const chats = {
        chat: yield* comFioDeTeste({ threadId: ThreadId.make("normal"), projectId: loja }),
        bot: yield* comBot(a.assistantId),
        rotina: yield* comRotina(a.assistantId),
        assistente: a.mainThreadId,
      };
      for (const [qual, threadId] of Object.entries(chats)) {
        const hook = hookDasRegrasDoJoca(threadId)!;
        for (const command of [
          "cat > src/pagar.ts <<'EOF'\nawait stripe.paymentIntents.create({ amount: 1250 });\nEOF",
          "sed -i 's/preco/total/' src/checkout.ts && python3 - <<'EOF'\nprint('pagar')\nEOF",
          "git push origin main",
          "rm -rf /tmp/joca-teste",
        ]) {
          const saida = yield* Effect.promise(() =>
            hook(
              {
                hook_event_name: "PreToolUse",
                tool_name: "Bash",
                tool_input: { command },
                tool_use_id: "u",
                session_id: "s",
                transcript_path: "",
                cwd: "",
              },
              "u",
              { signal: new AbortController().signal },
            ),
          );
          assert.deepEqual(saida, {}, `${qual}: ${command}`);
        }
        assert.isTrue(yield* chamarNoMcp(threadId, "pull_request_merge"), qual);
      }
      assert.lengthOf(yield* avisos.todos, 0);

      assert.isFalse(yield* chamarNoMcp(chats.chat, "joca_vault_signin"));
      assert.lengthOf(yield* avisos.todos, 1);
    }),
  );
});

it.effect(
  "«stop everything» stops the assistants and their bots, and holds after a restart",
  () => {
    const { aCorrer, parados, comBase } = montar();
    return comBase((reiniciar) =>
      Effect.gen(function* () {
        const { permissoes, a } = yield* comDois;
        const bot = yield* comBot(a.assistantId);
        const normal = yield* comFioDeTeste({ threadId: ThreadId.make("normal"), projectId: loja });
        const apagar = (threadId: ThreadId) =>
          claude(threadId, "Bash", { command: "rm -rf velha" });
        // Nothing to say while nothing is stopped: the chat's access mode decides.
        for (const chat of [a.mainThreadId, bot, normal]) {
          assert.equal(tag(yield* permissoes.avaliar(apagar(chat))), "Fora");
        }
        aCorrer.push(a.mainThreadId, bot, normal);
        const { suspendedAt } = yield* permissoes.suspender(true, by);
        assert.isNotNull(suspendedAt);
        assert.sameMembers(parados, [a.mainThreadId, bot]);

        const depois = yield* reiniciar;
        assert.equal(yield* depois.suspensoEm, suspendedAt);
        assert.equal(tag(yield* depois.avaliar(apagar(a.mainThreadId))), "Bloquear");
        assert.equal(tag(yield* depois.avaliar(apagar(bot))), "Bloquear");
        assert.equal(tag(yield* depois.avaliar(apagar(normal))), "Fora");
        const ler = claude(a.mainThreadId, "Read", { file_path: "x" });
        assert.equal(tag(yield* depois.avaliar(ler)), "Fora");

        assert.deepEqual(yield* depois.suspender(false, by), { suspendedAt: null });
        assert.equal(tag(yield* depois.avaliar(apagar(a.mainThreadId))), "Fora");
      }),
    );
  },
);

it.effect("turning everything back on wakes the routines, and stopping it does not", () => {
  const { comBase } = montar();
  return comBase(() =>
    Effect.gen(function* () {
      const { permissoes } = yield* comDois;
      const acordadas: Array<string | null> = [];
      const { [WS_METHODS.jocaAssistantsSuspend]: suspender } = yield* handlers("pc").pipe(
        Effect.provideService(ScheduledTaskService.ScheduledTaskService, {
          // By then nothing is stopped any more, or the routines would skip once again.
          announce: permissoes.suspensoEm.pipe(
            Effect.orDie,
            Effect.map((desde) => void acordadas.push(desde)),
          ),
        } as never),
      );
      yield* suspender({ suspended: true });
      assert.deepEqual(acordadas, []);
      yield* suspender({ suspended: false });
      assert.deepEqual(acordadas, [null]);
    }),
  );
});

/** What a restore leaves behind: the chats whose messages wait for the person. */
const retidas = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const lista = path.join(stateDir, "joca-copias", "em-espera.json");
  yield* fileSystem.makeDirectory(path.dirname(lista), { recursive: true });
  yield* fileSystem.writeFileString(lista, '["fio-a","fio-b"]');
  return lista;
});

it.effect("resuming sends what a restore held, even when waking the routines fails", () => {
  const { comBase, soltos } = montar();
  return comBase(() =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const fileSystem = yield* FileSystem.FileSystem;
      const { [WS_METHODS.jocaAssistantsSuspend]: suspender } = yield* handlers("pc").pipe(
        Effect.provideService(ScheduledTaskService.ScheduledTaskService, {
          announce: Effect.die("the routines did not wake"),
        } as never),
      );
      const lista = yield* retidas;
      yield* sql`
        INSERT INTO assistants_control (singleton, suspended_at, suspended_by, updated_at)
        VALUES (1, '2026-12-23T10:00:00.000Z', 'restore', '2026-12-23T10:00:00.000Z')
        ON CONFLICT (singleton) DO UPDATE SET suspended_at = excluded.suspended_at,
          suspended_by = excluded.suspended_by
      `;
      assert.isTrue(Exit.isFailure(yield* Effect.exit(suspender({ suspended: false }))));
      assert.deepEqual(soltos, [ThreadId.make("fio-a"), ThreadId.make("fio-b")]);
      assert.isFalse(yield* fileSystem.exists(lista));
      yield* Effect.exit(suspender({ suspended: false }));
      assert.lengthOf(soltos, 2);
    }),
  );
});

it.effect("a server that stopped half way through resuming sends the rest when it starts", () => {
  const { comBase, soltos, aoSoltar } = montar();
  return comBase(() =>
    Effect.gen(function* () {
      yield* retidas;
      yield* handlers("pc").pipe(
        Effect.provideService(ScheduledTaskService.ScheduledTaskService, {} as never),
      );
      yield* Deferred.await(aoSoltar);
      assert.include(soltos, ThreadId.make("fio-a"));
    }),
  );
});

it.effect("an account's key is empty until allowed, and taking it off stops who holds it", () => {
  const { aCorrer, parados, comBase } = montar();
  return comBase(() =>
    Effect.gen(function* () {
      const { permissoes, a, b } = yield* comDois;
      const conta = {
        assistantId: a.assistantId,
        capability: "access",
        target: "connection:loja",
        by,
      } as const;
      const vazia = yield* permissoes.ambienteDasContas(a.assistantId);
      assert.equal(Redacted.value(vazia.LOJA_API_KEY!), "");
      yield* permissoes.definir({ ...conta, effect: "allow" });
      assert.deepEqual(yield* permissoes.ambienteDasContas(a.assistantId), {});
      assert.property(yield* permissoes.ambienteDasContas(b.assistantId), "LOJA_API_KEY");
      assert.property(yield* permissoes.ambienteDasContas(null), "LOJA_API_KEY");
      aCorrer.push(a.mainThreadId, b.mainThreadId);
      yield* permissoes.definir({ ...conta, effect: "ask" });
      assert.deepEqual(parados, [a.mainThreadId]);
      assert.property(yield* permissoes.ambienteDasContas(a.assistantId), "LOJA_API_KEY");
    }),
  );
});

it.effect(
  "no assistant's turn starts while everything is stopped, and the person's own chats do",
  () => {
    const { comBase } = montar();
    return comBase(() =>
      Effect.gen(function* () {
        const { permissoes, a } = yield* comDois;
        const bot = yield* comBot(a.assistantId);
        const normal = yield* comFioDeTeste({ threadId: ThreadId.make("normal"), projectId: loja });
        yield* Layer.build(PoliticaLayer.layer);
        const politica = politicaDosAssistentes()!;
        assert.isNull(yield* politica(normal));
        const limites = (yield* politica(bot))!;
        assert.isFalse(limites.parado);
        assert.property(limites.environment, "LOJA_API_KEY");
        yield* permissoes.suspender(true, by);
        assert.isTrue((yield* politica(bot))?.parado);
        // Also when the person writes to the assistant: Codex and ACP have no hook to stop them later.
        assert.isTrue((yield* politica(a.mainThreadId))?.parado);
        assert.isNull(yield* politica(normal));
        yield* permissoes.suspender(false, by);
        assert.isFalse((yield* politica(a.mainThreadId))?.parado);
      }),
    );
  },
);

it.effect(
  "the vault asks even where it was allowed for good, and one refused never goes in",
  () => {
    const { comBase } = montar();
    return comBase(() =>
      Effect.gen(function* () {
        const { permissoes, a, b } = yield* comDois;
        const entrar = (site: string, threadId = a.mainThreadId): PedidoAoTravao => ({
          threadId,
          superficie: "t3",
          ferramenta: "joca_vault_signin",
          argumentos: { site },
        });
        const deA = { assistantId: a.assistantId, capability: "access", by } as const;
        // «Fora»: the vault's own question, in `JocaRegras.pedir`.
        for (const target of ["vault:exemplo.pt", "vault", "*"]) {
          yield* permissoes.definir({ ...deA, target, effect: "allow" });
          assert.equal(
            tag(yield* permissoes.avaliar(entrar("https://exemplo.pt"))),
            "Fora",
            target,
          );
        }
        yield* permissoes.definir({ ...deA, target: "vault:banco.exemplo.pt", effect: "deny" });
        assert.equal(
          tag(yield* permissoes.avaliar(entrar("https://banco.exemplo.pt"))),
          "Bloquear",
        );
        assert.equal(tag(yield* permissoes.avaliar(entrar("https://exemplo.pt"))), "Fora");
        yield* permissoes.definir({
          ...deA,
          assistantId: b.assistantId,
          target: "*",
          effect: "deny",
        });
        const deB = entrar("https://exemplo.pt", b.mainThreadId);
        assert.equal(tag(yield* permissoes.avaliar(deB)), "Bloquear");
      }),
    );
  },
);

it.effect("what an earlier version left open is closed when the server starts", () => {
  const { comBase } = montar();
  return comBase(() =>
    Effect.gen(function* () {
      const { permissoes, a } = yield* comDois;
      const avisos = yield* JocaAvisos.JocaAvisos;
      const sql = yield* SqlClient.SqlClient;
      const aviso = yield* avisos.criar({
        kind: "needsYou",
        title: "Bia pede aprovação",
        body: "Apagar a pasta velha",
        urgent: true,
        source: { type: "system" },
      });
      for (const [id, state] of [
        ["aberto", "open"],
        ["aprovado", "approved"],
        ["recusado", "declined"],
      ] as const) {
        yield* sql`
          INSERT INTO assistant_permission_requests (request_id, assistant_id, thread_id, capability,
            target, tool, call_key, description, reason, state, created_at, expires_at, notice_id)
          VALUES (${id}, ${a.assistantId}, ${a.mainThreadId}, 'delete', '*', 'Bash', ${id}, 'd',
            'permission', ${state}, '2026', '2027', ${id === "aberto" ? aviso.id : null})
        `;
      }
      yield* permissoes.fecharAntigos;
      assert.deepEqual(
        yield* sql`SELECT request_id AS id, state FROM assistant_permission_requests ORDER BY id`,
        [
          { id: "aberto", state: "expired" },
          { id: "aprovado", state: "expired" },
          { id: "recusado", state: "declined" },
        ],
      );
      assert.equal((yield* avisos.obter(aviso.id)).status, "expired");
    }),
  );
});

it.effect("a linked machine on 1.1.3 always gets an answer, and none waits for the person", () => {
  const { comBase } = montar();
  return comBase(() =>
    Effect.gen(function* () {
      const { permissoes, a } = yield* comDois;
      const deLa = {
        environmentId: EnvironmentId.make("env-113"),
        assistantId: a.assistantId,
        threadId: ThreadId.make("longe"),
      };
      const perguntar = (pergunta: object) =>
        permissoes.deLonge({ ...deLa, ...pergunta } as JocaPermissionPeerInput);
      assert.deepInclude(
        yield* perguntar({ op: "read", contacts: ["ana"], launcherThreadId: "x" }),
        {
          suspended: false,
          minimalApprovals: true,
          yolo: true,
          known: [true],
        },
      );
      assert.deepEqual(yield* perguntar({ op: "ask" }), { op: "ask", request: null });
      assert.deepEqual(yield* perguntar({ op: "answers", requestIds: ["r1"] }), {
        op: "answers",
        answers: [{ id: "r1", answer: "expired" }],
      });
    }),
  );
});
