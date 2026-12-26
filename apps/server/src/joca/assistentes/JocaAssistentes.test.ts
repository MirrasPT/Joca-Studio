// oxlint-disable effecttsgo/node-builtin-import -- It reads the app's own code, for a pure check.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { assert, it } from "@effect/vitest";
import {
  AssistantId,
  EnvironmentId,
  MessageId,
  type OrchestrationV2BotOrigin,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerEnvironment from "../../environment/ServerEnvironment.ts";
import * as Sqlite from "../../persistence/Sqlite.ts";
import { AUTORIDADE_ILEGIVEL, type AutoridadeDoFio, SEM_AUTORIDADE } from "./autoridade.ts";
import { FORMAS_DE_MENSAGEM, type MensagemQueChega } from "./deQuemFala.ts";
import * as JocaAssistentes from "./JocaAssistentes.ts";
import { comAssistenteDeTeste, comFioDeTeste } from "./testkit.ts";

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const maquina = EnvironmentId.make("env-dev");
const comBase = Effect.provide(
  Layer.effect(JocaAssistentes.JocaAssistentes, JocaAssistentes.make).pipe(
    Layer.provideMerge(Sqlite.layerMemory),
    Layer.provide(
      Layer.succeed(ServerEnvironment.ServerEnvironmentIdentity, {
        getEnvironmentId: Effect.succeed(maquina),
      }),
    ),
  ),
);

const loja = ProjectId.make("project:loja");
const bot = (extra: Partial<OrchestrationV2BotOrigin> = {}): OrchestrationV2BotOrigin => ({
  launcher: { environmentId: null, threadId: ThreadId.make("thread:lancador") },
  assistantId: null,
  assistantEnvironmentId: null,
  launchedAt: "2026-12-01T09:00:00.000Z",
  promotedAt: null,
  promotedBy: null,
  ...extra,
});

it.effect("a new install has no assistants, and a change sends a new snapshot", () =>
  Effect.gen(function* () {
    const assistentes = yield* JocaAssistentes.JocaAssistentes;
    const vazio = yield* Stream.runHead(assistentes.mudancas);
    assert.deepEqual(Option.getOrThrow(vazio), { assistants: [], suspendedAt: null, import: null });

    const vistos: Array<number> = [];
    const leitor = yield* assistentes.mudancas.pipe(
      Stream.tap((atual) => Effect.sync(() => vistos.push(atual.assistants.length))),
      Stream.tap((atual) =>
        atual.assistants.length > 0
          ? Effect.void
          : comAssistenteDeTeste().pipe(Effect.andThen(assistentes.publicarMudanca)),
      ),
      Stream.take(2),
      Stream.runDrain,
      Effect.forkChild,
    );
    yield* Fiber.join(leitor);
    assert.deepEqual(vistos, [0, 1]);

    const { assistantId } = yield* comAssistenteDeTeste("b", { name: "Bia" });
    const lido = yield* assistentes.obter(assistantId);
    assert.include(lido, { name: "Bia", environmentId: maquina, state: "ready", revision: 1 });
    const falta = yield* Effect.flip(assistentes.obter(AssistantId.make("outro")));
    assert.equal(falta.reason, "not-found");
  }).pipe(comBase),
);

it.effect("a damaged row never hides the other assistants", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const assistentes = yield* JocaAssistentes.JocaAssistentes;
    yield* comAssistenteDeTeste("a");
    const { assistantId: semVoz } = yield* comAssistenteDeTeste("b", { name: "Bia" });
    const { assistantId: semNome } = yield* comAssistenteDeTeste("c");
    yield* sql`UPDATE assistants SET voice_json = '{' WHERE assistant_id = ${semVoz}`;
    yield* sql`UPDATE assistants SET revision = 'x' WHERE assistant_id = ${semNome}`;

    const lidos = yield* assistentes.listar;

    assert.deepEqual(
      lidos.map(({ name, voice }) => [name, voice]),
      [
        ["Assistant a", null],
        ["Bia", null],
      ],
    );
  }).pipe(comBase),
);

it.effect("tells which assistant answers for a chat", () =>
  Effect.gen(function* () {
    const assistentes = yield* JocaAssistentes.JocaAssistentes;
    const sql = yield* SqlClient.SqlClient;
    const a = yield* comAssistenteDeTeste("a");
    const b = yield* comAssistenteDeTeste("b");
    const quem = (id: ThreadId) => assistentes.autoridadeDoFio(id);
    const fio = (id: string, extra: object = {}) =>
      comFioDeTeste({ threadId: ThreadId.make(id), projectId: loja, ...extra });
    const de = (
      assistantId: AssistantId,
      papel: "main" | "routine" | "bot" | "other",
      environmentId: EnvironmentId | null = null,
    ): AutoridadeDoFio => ({ tipo: "assistente", assistantId, environmentId, papel });
    const nenhuma = SEM_AUTORIDADE;

    assert.deepEqual(yield* quem(a.mainThreadId), de(a.assistantId, "main"));
    assert.deepEqual(yield* quem(yield* fio("normal")), nenhuma);
    assert.deepEqual(
      yield* quem(yield* fio("na-secretaria", { projectId: b.projectId })),
      de(b.assistantId, "other"),
    );

    const doBot = yield* fio("bot", { bot: bot({ assistantId: a.assistantId }) });
    assert.deepEqual(yield* quem(doBot), de(a.assistantId, "bot"));
    assert.deepEqual(
      yield* quem(
        yield* fio("bot-de-fora", {
          bot: bot({
            assistantId: a.assistantId,
            assistantEnvironmentId: EnvironmentId.make("env-outra"),
          }),
        }),
      ),
      de(a.assistantId, "bot", EnvironmentId.make("env-outra")),
    );
    // Launched by an ordinary chat: nobody's authority, and still nobody driving it.
    assert.deepEqual(yield* quem(yield* fio("bot-de-chat", { bot: bot() })), {
      ...nenhuma,
      bot: true,
    });
    assert.deepEqual(
      yield* quem(
        yield* fio("bot-de-chat-promovido", {
          bot: bot({ promotedAt: "2026-12-01T10:00:00.000Z" }),
        }),
      ),
      nenhuma,
    );
    // Promoting takes the authority away, even inside the assistant's folder.
    assert.deepEqual(
      yield* quem(
        yield* fio("promovido", {
          projectId: a.projectId,
          bot: bot({ assistantId: a.assistantId, promotedAt: "2026-12-01T10:00:00.000Z" }),
        }),
      ),
      nenhuma,
    );

    // A subagent answers to the chat at the top, however deep it is.
    const filho = yield* fio("filho", { subagentOf: a.mainThreadId });
    assert.deepEqual(yield* quem(filho), de(a.assistantId, "bot"));
    assert.deepEqual(
      yield* quem(yield* fio("neto", { subagentOf: filho })),
      de(a.assistantId, "bot"),
    );
    assert.deepEqual(
      yield* quem(yield* fio("filho-normal", { subagentOf: ThreadId.make("normal") })),
      nenhuma,
    );

    // The routine's part is the run's, not the chat's.
    const rotina = yield* fio("rotina", { bot: bot({ assistantId: b.assistantId }) });
    const correr = (ordinal: number, payload: object) =>
      Effect.gen(function* () {
        const id = `mensagem-${ordinal}`;
        yield* sql`
          INSERT INTO orchestration_v2_projection_messages (
            message_id, thread_id, role, streaming, created_at, updated_at, payload_json
          ) VALUES (${id}, ${rotina}, 'user', 0, '2026-12-01', '2026-12-01',
            ${encodeJson({ id, createdBy: "user", ...payload })})
        `;
        yield* sql`
          INSERT INTO orchestration_v2_projection_runs (
            run_id, thread_id, ordinal, provider, status, requested_at, payload_json
          ) VALUES (${`run-${ordinal}`}, ${rotina}, ${ordinal}, 'claudeAgent', 'running',
            '2026-12-01', ${encodeJson({ userMessageId: id })})
        `;
      });
    // Before the task knows its chat, and after someone deletes the task, it is still a routine.
    yield* correr(1, { scheduledTaskId: "task-1" });
    assert.deepEqual(yield* quem(rotina), de(b.assistantId, "routine"));
    // Something the app itself says afterwards goes on with the routine's work.
    yield* correr(2, { createdBy: "agent" });
    assert.deepEqual(yield* quem(rotina), de(b.assistantId, "routine"));
    // The person writes in that same chat.
    yield* correr(3, {});
    assert.deepEqual(yield* quem(rotina), de(b.assistantId, "bot"));
  }).pipe(comBase),
);

it.effect("a chat an assistant opened, or is writing to, keeps that assistant's limits", () =>
  Effect.gen(function* () {
    const assistentes = yield* JocaAssistentes.JocaAssistentes;
    const sql = yield* SqlClient.SqlClient;
    const a = yield* comAssistenteDeTeste("a");
    const b = yield* comAssistenteDeTeste("b");
    const fio = (id: string, extra: object = {}) =>
      comFioDeTeste({ threadId: ThreadId.make(id), projectId: loja, ...extra });
    const deQuem = (id: ThreadId) =>
      Effect.map(assistentes.autoridadeDoFio(id), (quem) =>
        quem.tipo === "nenhuma" ? null : quem.assistantId,
      );
    const aberto = {
      assistantId: a.assistantId,
      launcher: { environmentId: null, threadId: a.mainThreadId },
      promotedAt: "2026-12-01T10:00:00.000Z",
    };
    // Opened as a chat, wherever it is; only the person takes the limits away.
    const chat = yield* fio("aberto", { bot: bot({ ...aberto, promotedBy: "agent" }) });
    assert.equal(yield* deQuem(chat), a.assistantId);
    assert.equal(
      yield* deQuem(
        yield* fio("em-b", {
          projectId: b.projectId,
          bot: bot({ ...aberto, promotedBy: "agent" }),
        }),
      ),
      a.assistantId,
    );
    assert.isNull(
      yield* deQuem(yield* fio("solto", { bot: bot({ ...aberto, promotedBy: "user" }) })),
    );

    // The person's own chat, while it works on what an assistant sent.
    const pessoa = yield* fio("pessoa");
    const filho = yield* fio("filho", { subagentOf: pessoa });
    const daPessoa = { createdBy: "user", creationSource: "web" };
    const turno = (ordinal: number, status: string, de: object, doTurno: object = {}) =>
      Effect.gen(function* () {
        const run = `run-${ordinal}`;
        yield* sql`
          INSERT INTO orchestration_v2_projection_runs
            (run_id, thread_id, ordinal, provider, status, requested_at, payload_json)
          VALUES (${run}, ${pessoa}, ${ordinal}, 'claudeAgent', ${status}, '2026-12-01',
            ${JSON.stringify({ userMessageId: `m-${ordinal}`, ...doTurno })})
        `;
        yield* sql`
          INSERT INTO orchestration_v2_projection_messages
            (message_id, thread_id, run_id, role, streaming, created_at, updated_at, payload_json)
          VALUES (${`m-${ordinal}`}, ${pessoa}, ${run}, 'user', 0, '2026-12-01', '2026-12-01',
            ${JSON.stringify(de)})
        `;
      });
    yield* turno(1, "completed", daPessoa);
    assert.isNull(yield* deQuem(pessoa));
    yield* turno(2, "running", { senderThreadId: chat });
    assert.equal(yield* deQuem(pessoa), a.assistantId);
    assert.equal(yield* deQuem(filho), a.assistantId);
    assert.deepEqual(yield* assistentes.donoDoFio(pessoa), SEM_AUTORIDADE);
    // What the person says next is theirs again, also while an assistant's message waits.
    yield* turno(3, "running", daPessoa);
    yield* turno(4, "queued", { senderThreadId: chat });
    assert.isNull(yield* deQuem(pessoa));
    // Its own subagent reporting back changes nothing.
    yield* turno(5, "running", { senderThreadId: filho });
    assert.isNull(yield* deQuem(pessoa));
    // Unless an assistant wrote to it: what comes back, by whatever name, is that assistant's.
    yield* sql`
      INSERT INTO orchestration_v2_projection_subagents (
        subagent_id, thread_id, parent_node_id, provider, child_thread_id, origin, status,
        updated_at, payload_json
      ) VALUES ('tarefa', ${pessoa}, 'n', 'codex', ${chat}, 'app_owned', 'completed',
        '2026-12-01', '{}')
    `;
    for (const [ordinal, [volta, dele]] of [
      [{ delegatedCompletion: { taskIds: ["tarefa"] } }, a.assistantId],
      [{ notification: { source: { launchedThreadId: chat } } }, a.assistantId],
      [{ notification: { source: { launchedThreadId: filho } } }, null],
      [{ notification: { source: { launchedThreadId: "apagado" } } }, null],
    ].entries() as IterableIterator<[number, [object, string | null]]>) {
      yield* turno(30 + 2 * ordinal, "completed", daPessoa);
      yield* turno(31 + 2 * ordinal, "completed", volta);
      assert.equal(yield* deQuem(pessoa), dele, JSON.stringify(volta));
    }
    yield* sql`DELETE FROM orchestration_v2_projection_runs WHERE ordinal >= 30`;
    const outra = EnvironmentId.make("env-outra");
    yield* turno(6, "running", {
      linkedSender: { assistant: { id: a.assistantId, environmentId: outra } },
    });
    assert.deepEqual(yield* assistentes.autoridadeDoFio(pessoa), {
      tipo: "assistente",
      assistantId: a.assistantId,
      environmentId: outra,
      papel: "bot",
    });
    // The other machine named an assistant this one does not believe is its own.
    yield* turno(7, "running", {
      linkedSender: { assistant: { id: null, environmentId: maquina } },
    });
    assert.deepEqual(yield* assistentes.autoridadeDoFio(pessoa), {
      tipo: "assistente",
      assistantId: null,
      environmentId: null,
      papel: "bot",
    });

    // Turns nobody wrote go on under whoever ruled the one before.
    yield* turno(8, "completed", daPessoa);
    yield* turno(9, "completed", { senderThreadId: chat });
    for (const [ordinal, [de, doTurno]] of [
      // What the app writes when a request is answered.
      [{ createdBy: "system", creationSource: "server" }],
      [{ ...daPessoa, notification: { summary: "Tests finished" } }],
      [{ ...daPessoa, scheduledTaskId: "task-1" }],
      [daPessoa, { usageLimitContinuationOfRunId: "run-9" }],
      [daPessoa, { restartContinuationOfRunId: "run-9" }],
      [daPessoa, { manualContinuationOfRunId: "run-9" }],
      // Nobody knows who began it.
      [{}],
    ].entries() as IterableIterator<[number, [object, object?]]>) {
      yield* turno(10 + ordinal, "completed", de, doTurno);
      assert.equal(yield* deQuem(pessoa), a.assistantId, JSON.stringify([de, doTurno]));
    }
    // A turn both wrote in is the assistant's to the end.
    yield* turno(20, "running", daPessoa);
    assert.isNull(yield* deQuem(pessoa));
    yield* sql`
      INSERT INTO orchestration_v2_projection_messages
        (message_id, thread_id, run_id, role, streaming, created_at, updated_at, payload_json)
      VALUES ('m-steer', ${pessoa}, 'run-20', 'user', 0, '2026-12-01', '2026-12-01',
        ${JSON.stringify({ senderThreadId: chat })})
    `;
    assert.equal(yield* deQuem(pessoa), a.assistantId);
  }).pipe(comBase),
);

it.effect("a turn nobody wrote is of whoever ruled the turn it comes from", () =>
  Effect.gen(function* () {
    const assistentes = yield* JocaAssistentes.JocaAssistentes;
    const sql = yield* SqlClient.SqlClient;
    const a = yield* comAssistenteDeTeste("a");
    const daPessoa = { createdBy: "user", creationSource: "web" };
    const doServidor = { createdBy: "agent", creationSource: "server" };
    const hora = (n: number) => `2026-12-01T10:${String(n).padStart(2, "0")}:00.000Z`;
    /** A chat with these turns, one a minute: what each one's message says, and the turn itself. */
    const comTurnos = Effect.fnUntraced(function* (
      nome: string,
      ...turnos: ReadonlyArray<readonly [de: object, doTurno?: object, mensagem?: string]>
    ) {
      const threadId = yield* comFioDeTeste({ threadId: ThreadId.make(nome), projectId: loja });
      for (const [n, [de, doTurno = {}, mensagem = `${nome}-m${n}`]] of turnos.entries()) {
        yield* sql`
          INSERT INTO orchestration_v2_projection_runs
            (run_id, thread_id, ordinal, provider, status, requested_at, payload_json)
          VALUES (${`${nome}-${n}`}, ${threadId}, ${n + 1}, 'codex', 'completed', ${hora(n)},
            ${JSON.stringify({ userMessageId: mensagem, startedAt: hora(n), ...doTurno })})
        `;
        yield* sql`
          INSERT INTO orchestration_v2_projection_messages
            (message_id, thread_id, run_id, role, streaming, created_at, updated_at, payload_json)
          VALUES (${mensagem}, ${threadId}, ${`${nome}-${n}`}, 'user', 0, ${hora(n)}, ${hora(n)},
            ${JSON.stringify(de)})
        `;
        yield* sql`
          INSERT INTO orchestration_v2_projection_nodes
            (node_id, thread_id, run_id, root_node_id, kind, status, payload_json)
          VALUES (${`${nome}-no${n}`}, ${threadId}, ${`${nome}-${n}`}, 'r', 'user_input', 'completed', '{}')
        `;
        yield* sql`
          INSERT INTO orchestration_v2_projection_runtime_requests
            (runtime_request_id, thread_id, node_id, kind, status, created_at, payload_json)
          VALUES (${`${nome}-pedido${n}`}, ${threadId}, ${`${nome}-no${n}`}, 'user_input', 'resolved',
            ${hora(n)}, '{}')
        `;
        yield* sql`
          INSERT INTO scheduled_tasks (
            task_id, title, prompt, enabled, schedule_json, project_id, model_selection_json,
            runtime_mode, interaction_mode, workspace_strategy_json, created_by, creation_source,
            created_at, updated_at, last_run_status, run_count, created_from_json
          ) VALUES (${`${nome}-tarefa${n}`}, 't', 'p', 1, '{}', ${loja}, '{}', 'full-access',
            'default', '{}', 'agent', 'mcp', ${hora(n)}, ${hora(n)}, 'idle', 0, ${JSON.stringify({ threadId })})
        `;
      }
      return threadId;
    });
    const manda = (threadId: ThreadId) =>
      Effect.map(assistentes.autoridadeDoFio(threadId), ({ tipo }) => tipo !== "nenhuma");
    const deAssistente = { ...doServidor, senderThreadId: a.mainThreadId };
    const aviso = (sourceRunId?: string, extra = {}) => ({
      ...doServidor,
      notification: { source: { kind: "command" }, sourceRunId, ...extra },
    });

    /** In the person's name, but not sent by one of their screens. */
    const escritaPelaApp = { createdBy: "user", creationSource: "server" };
    const nomesDe = (dono: string) =>
      Object.keys(FORMAS_DE_MENSAGEM).filter((forma) => FORMAS_DE_MENSAGEM[forma] === dono);
    /** What opens the last turn, given the turn that caused it: the assistant's, then the person's. */
    const origens: ReadonlyArray<
      readonly [string, (chat: string, n: number) => readonly [object, object?, string?]]
    > = [
      ["a command in the background", (chat, n) => [aviso(`${chat}-${n}`)]],
      ["a monitor", (chat, n) => [aviso(`${chat}-${n}`, { source: { kind: "monitor" } })]],
      [
        "a delegated task of another machine",
        (chat, n) => [
          {
            ...doServidor,
            delegatedCompletion: { parentRunId: `${chat}-${n}`, generation: 1, taskIds: ["x"] },
          },
        ],
      ],
      ...nomesDe("pedido").map(
        (forma) =>
          [
            `what is said to a request, ${forma}`,
            (chat: string, n: number) =>
              [escritaPelaApp, {}, `${forma}${chat}-pedido${n}`] as const,
          ] as const,
      ),
      ["an answer from a screen", (chat, n) => [daPessoa, {}, `async-answer:${chat}-pedido${n}`]],
      ["a restart", (chat, n) => [aviso(), { restartContinuationOfRunId: `${chat}-${n}` }]],
      ["a limit", (chat, n) => [doServidor, { usageLimitContinuationOfRunId: `${chat}-${n}` }]],
      ["a resume", (chat, n) => [doServidor, { manualContinuationOfRunId: `${chat}-${n}` }]],
      ["a task", (chat, n) => [{ ...doServidor, scheduledTaskId: `${chat}-tarefa${n}` }]],
    ];
    for (const [qual, abre] of origens) {
      for (const [n, esperado] of [
        [0, true],
        [1, false],
      ] as const) {
        const nome = `${qual} ${n}`;
        const fio = yield* comTurnos(nome, [deAssistente], [daPessoa], abre(nome, n));
        assert.equal(yield* manda(fio), esperado, nome);
        // What the person writes next is theirs, and what they then leave running too.
        const depois = `${nome} depois`;
        assert.isFalse(
          yield* manda(
            yield* comTurnos(depois, [deAssistente], [daPessoa], abre(depois, n), [daPessoa]),
          ),
          depois,
        );
      }
    }

    // Whatever the app names itself, in a chat an assistant once wrote in.
    assert.sameMembers(nomesDe("pessoa"), [
      "joca-audio:",
      "joca-correction:",
      "joca-screen-",
      "joca-skill:",
    ]);
    for (const [forma, dono] of Object.entries(FORMAS_DE_MENSAGEM)) {
      const abre = [escritaPelaApp, {}, `${forma}x`] as const;
      const fio = yield* comTurnos(`forma ${forma}`, [deAssistente], [daPessoa], abre);
      assert.equal(yield* manda(fio), dono !== "pessoa", forma);
      if (dono !== "pessoa") continue;
      // What it leaves running is the person's too; an assistant's words are never theirs.
      assert.isFalse(
        yield* manda(
          yield* comTurnos(
            `aviso ${forma}`,
            [deAssistente],
            [escritaPelaApp, {}, `${forma}y`],
            [aviso(`aviso ${forma}-1`)],
          ),
        ),
        forma,
      );
      assert.isTrue(
        yield* manda(yield* comTurnos(`dele ${forma}`, [deAssistente, {}, `${forma}z`])),
        forma,
      );
    }
    // The person refuses with a reason, in a turn they opened by writing or by voice, and it goes on.
    const explica = (chat: string, n: number) => sql`
      INSERT INTO orchestration_v2_projection_messages
        (message_id, thread_id, run_id, role, streaming, created_at, updated_at, payload_json)
      VALUES (${`approval-feedback:${chat}-pedido${n}`}, ${chat}, ${`${chat}-${n}`}, 'user', 0,
        ${hora(n).replace(":00.", ":30.")}, ${hora(n)}, ${JSON.stringify(escritaPelaApp)})
    `;
    for (const [qual, abre, dele] of [
      ["escrita", () => [daPessoa], false],
      ["voz", (chat: string) => [escritaPelaApp, {}, `joca-audio:${chat}`], false],
      ["assistente", () => [deAssistente], true],
    ] as ReadonlyArray<
      readonly [string, (chat: string) => readonly [object, object?, string?], boolean]
    >) {
      const fio = yield* comTurnos(qual, [deAssistente], abre(qual));
      yield* explica(qual, 1);
      assert.equal(yield* manda(fio), dele, qual);
      // And so is what it leaves running from then on.
      const depois = `${qual} depois`;
      const comAviso = yield* comTurnos(depois, [deAssistente], abre(depois), [
        aviso(`${depois}-1`),
      ]);
      yield* explica(depois, 1);
      assert.equal(yield* manda(comAviso), dele, depois);
    }

    // The person's answer to what the chat asked goes on under whoever ruled the turn before.
    const daApp = { createdBy: "system", creationSource: "server" };
    const resposta = (nome: string, n = 0) => [daApp, {}, `joca-reg:${nome}-${n}`] as const;
    for (const [nome, turnos, dele] of [
      ["resposta-pessoa", [[deAssistente], [daPessoa]], false],
      ["resposta-assistente", [[daPessoa], [deAssistente]], true],
    ] as const) {
      const chat = yield* comTurnos(nome, ...turnos, resposta(nome), resposta(nome, 1));
      assert.equal(yield* manda(chat), dele, nome);
      const aChegar = yield* assistentes.autoridadeDaMensagem({
        ...daApp,
        threadId: chat,
        messageId: MessageId.make(`joca-reg:${nome}-2`),
      } as never);
      assert.equal(aChegar.tipo !== "nenhuma", dele, nome);
    }
    // The name alone is not enough: whoever says it is named, or may be anyone.
    for (const [i, de] of [
      { ...daApp, senderThreadId: a.mainThreadId },
      { createdBy: "agent", creationSource: "mcp" },
      { createdBy: "system", creationSource: "web" },
    ].entries()) {
      const nome = `resposta-falsa-${i}`;
      assert.isTrue(
        yield* manda(
          yield* comTurnos(nome, [deAssistente], [daPessoa], [de, {}, `joca-reg:${nome}`]),
        ),
        nome,
      );
    }

    // A chain of them goes back to the first.
    assert.isTrue(
      yield* manda(
        yield* comTurnos(
          "cadeia",
          [deAssistente],
          [daPessoa],
          [aviso("cadeia-0")],
          [daPessoa],
          [aviso("cadeia-2")],
        ),
      ),
    );
    // Nobody knows where it comes from: it may be any assistant that was ever here.
    const semOrigem = [
      aviso(),
      aviso("apagado"),
      { ...doServidor },
      { createdBy: "system", creationSource: "server" },
      aviso(undefined, { threads: [{ threadId: "la", environmentId: "outra" }] }),
    ];
    for (const [i, de] of semOrigem.entries()) {
      assert.isTrue(
        yield* manda(yield* comTurnos(`ja-${i}`, [deAssistente], [daPessoa], [daPessoa], [de])),
        JSON.stringify(de),
      );
      assert.isFalse(
        yield* manda(yield* comTurnos(`nunca-${i}`, [daPessoa], [daPessoa], [de])),
        JSON.stringify(de),
      );
    }
    assert.isFalse(
      yield* manda(
        yield* comTurnos("recusado", [deAssistente, { startedAt: null }], [daPessoa], [aviso()]),
      ),
    );
    // By the same rule it does not join a turn of the person's while it arrives.
    const chat = yield* comTurnos("a-chegar", [deAssistente], [daPessoa]);
    for (const [de, esperado] of [
      [aviso("a-chegar-0"), true],
      [aviso("a-chegar-1"), false],
      [aviso(), true],
      [{ ...daPessoa, messageId: "nova" }, false],
      [{ ...daPessoa, messageId: "async-answer:a-chegar-pedido0" }, true],
      [{ ...daPessoa, messageId: "async-answer:a-chegar-pedido1" }, false],
    ] as const) {
      const quem = yield* assistentes.autoridadeDaMensagem({
        threadId: chat,
        ...de,
      } as MensagemQueChega);
      assert.equal(quem.tipo !== "nenhuma", esperado, JSON.stringify(de));
    }
  }).pipe(comBase),
);

/**
 * Names with no beginning of their own, by file. Said by a client, they are of whoever is there;
 * otherwise only the fields of the message tell whose it is, and with none it may be anyone's.
 */
const SEM_COMECO: Readonly<Record<string, ReadonlyArray<string>>> = {
  // As they were kept, or as the caller gives them.
  "apps/server/src/joca/assistente/rotinas/JocaRotinasMotor.ts": ["userMessageId"],
  "apps/server/src/joca/ecra/store.ts": ["row.message_id"],
  "apps/server/src/joca/tradutor/gate.ts": ["row.messageId"],
  "apps/server/src/orchestration-v2/ProjectionStore.ts": ["meta.message_id"],
  "apps/server/src/orchestration-v2/legacy/LegacyV1ThreadImporter.ts": ["row.message_id"],
  // Brought from elsewhere: they open no turn, or say who sent them.
  "apps/server/src/orchestration-v2/importedHistory.ts": ["`${input.threadId}:${suffix}`"],
  "packages/contracts/src/orchestratorMcp.ts": ["`${threadId}:continue`"],
  // An agent's, with its chat in the message.
  "apps/server/src/mcp/WorktreeMcpService.ts": ['part("message", "worktree-continuation")'],
  "apps/server/src/mcp/toolkits/attachment/handlers.ts": ["yield* newCommandId()"],
  "apps/server/src/mcp/toolkits/project/handlers.ts": ["commandId"],
  "apps/server/src/workflows/WorkflowAgentThreads.ts": ["yield* idOf(input.key)"],
  // With its task in the message.
  "apps/server/src/scheduledTasks/ScheduledTaskService.ts": ["`${message.id}:moved`"],
  "packages/provider-core/src/server/IdAllocator.ts": ["MessageId.make"],
  "packages/client-runtime/src/operations/commands.ts": ["yield* allocateCommandId(input)"],
  "packages/client-runtime/src/state/threadFeedback.ts": ["`${submission.id}:feedback`"],
};

/** Names whose beginning is put together somewhere else. */
const COMPOSTAS: Readonly<Record<string, ReadonlyArray<string>>> = {
  "apps/server/src/joca/audio/entregar.ts: id": ["joca-audio:"],
  // `enviarMensagem`: the app's own notices, and a recording that waited.
  "apps/server/src/joca/copias/guardados.ts: id": [
    "joca-cofre:",
    "joca-permissoes:",
    "joca-reg:",
    "joca-screen-",
  ],
  "apps/server/src/joca/bots/JocaBotsMotor.ts: `message:${id}`": ["message:joca-bot:"],
  "apps/server/src/peer/RemoteDelegation.ts: `message:${prefix}${id}`": [
    "message:remote-question:",
  ],
  'apps/server/src/orchestration-v2/IdleCompactionService.ts: `${save ? IDLE_SAVE_MESSAGE_PREFIX : "idle-compact:"}${threadId}:${run.id}`':
    ["idle-save:", "idle-compact:"],
};

it("knows every way the app names a message, so that each one has an owner", () => {
  const raiz = NodePath.resolve(import.meta.dirname, "../../../../..");
  const codigo = new Map<string, string>();
  for (const grupo of ["apps", "packages"]) {
    for (const parte of NodeFS.readdirSync(NodePath.join(raiz, grupo))) {
      const src = NodePath.join(raiz, grupo, parte, "src");
      if (parte === "provider-testing" || !NodeFS.existsSync(src)) continue;
      for (const nome of NodeFS.readdirSync(src, { recursive: true, encoding: "utf8" })) {
        const ficheiro = nome.replaceAll("\\", "/");
        if (!/\.tsx?$/u.test(ficheiro)) continue;
        if (/\.test\.|testkit|fixtures|_generated|showcase/iu.test(ficheiro)) continue;
        codigo.set(
          `${grupo}/${parte}/src/${ficheiro}`,
          NodeFS.readFileSync(NodePath.join(src, nome), "utf8"),
        );
      }
    }
  }
  const constantes = new Map(
    [...codigo.values()].flatMap((texto) =>
      [...texto.matchAll(/const ([A-Z][A-Z_]+) = "([^"\n]*)"/gu)].map(
        ([, nome, valor]) => [nome!, valor!] as const,
      ),
    ),
  );
  /** What is between the bracket that ends at `de` and the one that closes it. */
  const ateFechar = (texto: string, de: number) => {
    let abertos = 1;
    let ate = de;
    for (; abertos > 0 && ate < texto.length; ate += 1) {
      if (texto[ate] === "(") abertos += 1;
      else if (texto[ate] === ")") abertos -= 1;
    }
    return texto
      .slice(de, ate - 1)
      .trim()
      .replace(/,$/u, "");
  };
  const vistas = new Set<string>();
  const porSaber: Array<string> = [];
  for (const [ficheiro, texto] of codigo) {
    for (const feita of texto.matchAll(/\bMessageId\.make\w*(\()?|(?<!null )\bas MessageId\b/gu)) {
      const dito =
        feita[1] === undefined ? feita[0] : ateFechar(texto, feita.index + feita[0].length);
      // A name kept in a variable is the last one written before.
      const guardado = /^\w+$/u.test(dito)
        ? [
            ...texto.slice(0, feita.index).matchAll(new RegExp(`const ${dito} = ([^;]+);`, "gu")),
          ].at(-1)?.[1]
        : undefined;
      const nome = (guardado ?? dito)
        .replace(/^input\.id \?\? /u, "")
        .replace(/\$\{(\w+)\}/gu, (tudo, constante) => constantes.get(constante) ?? tudo)
        // Written in pieces, which are joined by the same sign.
        .replace(/^(?:joinId\(|\[\s*)"message",\s*"([\w-]+)",/u, '"message:$1:"');
      const comeco = /^["`]([^"`$]*)/u.exec(nome)?.[1] ?? "";
      const formas =
        COMPOSTAS[`${ficheiro}: ${nome}`] ??
        Object.keys(FORMAS_DE_MENSAGEM).filter((forma) => comeco.startsWith(forma));
      for (const forma of formas) vistas.add(forma);
      const doCliente = comeco === "" && /^apps\/(?:web|mobile|desktop)\//u.test(ficheiro);
      if (formas.length === 0 && !doCliente && SEM_COMECO[ficheiro]?.includes(nome) !== true) {
        porSaber.push(`${ficheiro}: ${nome}`);
      }
    }
  }
  assert.deepEqual(porSaber, [], "tell in FORMAS_DE_MENSAGEM who is behind these");
  assert.deepEqual([...vistas].toSorted(), Object.keys(FORMAS_DE_MENSAGEM).toSorted());
});

it.effect("a chat it cannot read counts as an assistant with no permission", () =>
  Effect.gen(function* () {
    const assistentes = yield* JocaAssistentes.JocaAssistentes;
    const sql = yield* SqlClient.SqlClient;
    const quem = (id: string) => assistentes.autoridadeDoFio(ThreadId.make(id));
    assert.deepEqual(yield* quem("nao-existe"), AUTORIDADE_ILEGIVEL);

    // A loop in the lineage ends instead of hanging.
    for (const [threadId, pai] of [
      ["x", "y"],
      ["y", "x"],
    ]) {
      yield* comFioDeTeste({
        threadId: ThreadId.make(threadId!),
        projectId: loja,
        subagentOf: ThreadId.make(pai!),
      });
    }
    assert.deepEqual(yield* quem("x"), AUTORIDADE_ILEGIVEL);

    yield* comFioDeTeste({ threadId: ThreadId.make("normal"), projectId: loja });
    yield* sql`DROP TABLE assistants`;
    assert.deepEqual(yield* quem("normal"), AUTORIDADE_ILEGIVEL);
  }).pipe(comBase),
);
