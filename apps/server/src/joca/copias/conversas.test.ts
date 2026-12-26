// oxlint-disable effecttsgo/node-builtin-import -- Real SQLite files in a temporary folder.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  CommandId,
  EventId,
  MessageId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { afterEach, assert, beforeEach, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ProviderReplayHarness from "../../../testkit/ProviderReplayHarness.ts";
import * as ServerConfig from "../../config.ts";
import { CodexProviderCapabilities } from "../../orchestration-v2/Adapters/CodexAdapterSupport.ts";
import * as EventSink from "../../orchestration-v2/EventSink.ts";
import * as Orchestrator from "../../orchestration-v2/Orchestrator.ts";
import * as ProviderAdapterRegistry from "../../orchestration-v2/ProviderAdapterRegistry.ts";
import { runMigrations } from "../../persistence/Migrations.ts";
import * as Sqlite from "../../persistence/Sqlite.ts";
import {
  aplicarReposicao,
  desistirDaReposicao,
  type PastasDaReposicao,
  prepararReposicao,
} from "./arranque.ts";
import { seccaoDasConversas } from "./conversas.ts";
import { ErroDeCopia, type ReposicaoPreparada } from "./seccoes.ts";

let raiz: string;
beforeEach(async () => {
  raiz = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "joca-conversas-"));
});
afterEach(() => NodeFSP.rm(raiz, { recursive: true, force: true }));

const AGORA = "2026-12-22T10:00:00.000Z";
const repor = (pastas: PastasDaReposicao, preparada: ReposicaoPreparada) =>
  prepararReposicao(pastas, [{ id: "conversas", preparada }], { agora: AGORA, id: "r1" });

const maquina = Effect.fn("maquina")(function* (nome: string, ligacao: string) {
  const base = NodePath.join(raiz, nome);
  const pastas: PastasDaReposicao = {
    baseDir: base,
    stateDir: base,
    plataforma: yield* HostProcess.Platform,
    dbPath: NodePath.join(base, "statev2.sqlite"),
    attachmentsDir: NodePath.join(base, "attachments"),
    pasta: NodePath.join(base, "joca-copias"),
  };
  yield* Effect.promise(async () => {
    await NodeFSP.mkdir(pastas.attachmentsDir, { recursive: true });
    await NodeFSP.mkdir(pastas.pasta);
    await NodeFSP.writeFile(NodePath.join(pastas.attachmentsDir, `${nome}.png`), nome);
  });
  yield* runMigrations().pipe(
    Effect.provide(NodeSqliteClient.layer({ filename: pastas.dbPath })),
    Effect.orDie,
  );
  const db = new NodeSqlite.DatabaseSync(pastas.dbPath);
  db.exec(`CREATE TABLE teste (dono TEXT); INSERT INTO teste VALUES ('${nome}')`);
  db.prepare(
    `INSERT INTO peer_environment_links
       (environment_id, secret_name, label, urls_json, access, linked_at, expires_at)
     VALUES (?, 'x', 'x', '[]', 'full-access', '2026-12-22', '2027-12-22')`,
  ).run(ligacao);
  db.close();
  return pastas;
});

const lerBase = (ficheiro: string) => {
  const db = new NodeSqlite.DatabaseSync(ficheiro, { readOnly: true });
  try {
    return {
      dono: db.prepare("SELECT dono FROM teste").get()?.dono,
      ligacoes: db
        .prepare("SELECT environment_id AS id FROM peer_environment_links")
        .all()
        .map((linha) => linha.id),
    };
  } finally {
    db.close();
  }
};

const exportarPara = async (pastas: PastasDaReposicao, destino: string) => {
  const temporaria = NodePath.join(raiz, `${destino}-tmp`);
  await NodeFSP.mkdir(temporaria);
  const exportada = await seccaoDasConversas(pastas).exportar(temporaria);
  for await (const ficheiro of exportada!.ficheiros) {
    const partes: Array<Uint8Array> = [];
    for await (const parte of ficheiro.ler()) partes.push(parte);
    const caminho = NodePath.join(raiz, destino, ficheiro.nome);
    await NodeFSP.mkdir(NodePath.dirname(caminho), { recursive: true });
    await NodeFSP.writeFile(caminho, Buffer.concat(partes));
  }
  return NodePath.join(raiz, destino);
};

it.effect("brings the conversations at the next start and keeps this machine's own links", () =>
  Effect.gen(function* () {
    const velha = yield* maquina("velha", "env-da-velha");
    const nova = yield* maquina("nova", "env-da-nova");
    yield* Effect.promise(async () => {
      const pasta = await exportarPara(velha, "copia");
      assert.deepStrictEqual(lerBase(NodePath.join(pasta, "conversas.sqlite")).ligacoes, []);

      const preparada = await seccaoDasConversas(nova).verificar({
        versao: 1,
        pasta,
        memoria: new Map(),
      });
      assert.strictEqual(lerBase(nova.dbPath).dono, "nova");
      await repor(nova, preparada);
      assert.strictEqual(lerBase(nova.dbPath).dono, "nova");
    });
    assert.strictEqual(yield* aplicarReposicao(nova), "reposta");
    yield* Effect.promise(async () => {
      assert.deepStrictEqual(lerBase(nova.dbPath), { dono: "velha", ligacoes: ["env-da-nova"] });
      assert.sameMembers(await NodeFSP.readdir(nova.attachmentsDir), ["nova.png", "velha.png"]);
      const guardadas = NodePath.join(nova.pasta, "antes-da-reposicao");
      const [anterior] = await NodeFSP.readdir(guardadas);
      assert.strictEqual(lerBase(NodePath.join(guardadas, anterior!)).dono, "nova");
    });
    assert.strictEqual(yield* aplicarReposicao(nova), "nada");
  }),
);

it.effect("refuses a damaged database and one from a newer app", () =>
  Effect.gen(function* () {
    const nova = yield* maquina("nova", "env-da-nova");
    yield* Effect.promise(async () => {
      const motivo = (pasta: string) =>
        seccaoDasConversas(nova)
          .verificar({ versao: 1, pasta, memoria: new Map() })
          .then(
            () => "aceitou",
            (cause: unknown) => (cause instanceof ErroDeCopia ? cause.motivo : String(cause)),
          );
      const estragada = await exportarPara(nova, "estragada");
      await NodeFSP.writeFile(NodePath.join(estragada, "conversas.sqlite"), "lixo");
      assert.strictEqual(await motivo(estragada), "estragada");
      const futura = await exportarPara(nova, "futura");
      const db = new NodeSqlite.DatabaseSync(NodePath.join(futura, "conversas.sqlite"));
      db.exec("INSERT INTO effect_sql_migrations (migration_id, name) VALUES (99999, 'Futura')");
      db.close();
      assert.strictEqual(await motivo(futura), "versao");
    });
  }),
);

it.effect("takes no new work that the restart would lose, and lets what runs end", () =>
  Effect.gen(function* () {
    const daqui = yield* maquina("daqui", "env-daqui");
    const vinda = yield* maquina("vinda", "env-vinda");
    const aberta = NodePath.join(daqui.pasta, "aberta");
    yield* Effect.promise(async () => {
      await NodeFSP.mkdir(aberta);
      await NodeFSP.copyFile(vinda.dbPath, NodePath.join(aberta, "conversas.sqlite"));
    });
    const instanceId = ProviderInstanceId.make("codex");
    const modelSelection = { instanceId, model: "gpt-5.4" };
    const threadId = ThreadId.make("thread:da-pessoa");
    const baseDeDados = Sqlite.layerMemory.pipe(Layer.provide(NodeServices.layer));
    const servidor = ProviderReplayHarness.layerWithRegistry(
      { name: "restore-pending" },
      ProviderAdapterRegistry.layerSingle({
        instanceId,
        driver: ProviderDriverKind.make("codex"),
        getCapabilities: () => Effect.succeed(CodexProviderCapabilities),
        planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" }),
        openSession: () => Effect.die("no provider here"),
      }),
      {
        databaseLayer: baseDeDados,
        runEffectWorker: false,
        serverConfig: Layer.effect(
          ServerConfig.ServerConfig,
          Effect.map(ServerConfig.ServerConfig, (config) => ({
            ...config,
            stateDir: NodePath.dirname(daqui.pasta),
          })),
        ).pipe(
          Layer.provide(ServerConfig.layerTest(raiz, raiz)),
          Layer.provide(NodeServices.layer),
          Layer.orDie,
        ),
        settings: {
          jocaPerson: { language: { value: '"pt"', revision: 1, updatedAt: AGORA } },
        },
      },
    );

    yield* Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const criar = (id: ThreadId) =>
        orchestrator.dispatch({
          type: "thread.create",
          commandId: CommandId.make(`command:create:${id}`),
          threadId: id,
          projectId: ProjectId.make("project:loja"),
          title: id,
          modelSelection,
          runtimeMode: "full-access",
          interactionMode: "default",
          branch: null,
          worktreePath: null,
          createdBy: "user",
          creationSource: "web",
        });
      const escrever = (id: string) =>
        orchestrator.dispatch({
          type: "message.dispatch",
          commandId: CommandId.make(`command:${id}`),
          threadId,
          messageId: MessageId.make(`message:${id}`),
          text: id,
          attachments: [],
          modelSelection,
          dispatchMode: { type: "queue_after_active" },
          createdBy: "user",
          creationSource: "web",
        });
      const corridas = Effect.map(orchestrator.getThreadProjection(threadId), ({ runs }) => runs);
      yield* criar(threadId);
      yield* escrever("a-correr");
      yield* escrever("em-fila");
      const [aCorrer] = yield* corridas;

      yield* Effect.promise(async () => {
        const preparada = await seccaoDasConversas(daqui).verificar({
          versao: 1,
          pasta: aberta,
          memoria: new Map(),
        });
        await repor(daqui, preparada);
      });
      const recusa = yield* escrever("depois-de-repor").pipe(Effect.flip);
      assert.strictEqual(recusa._tag, "OrchestratorRestorePendingError");
      assert.match(recusa.message, /falta reiniciar a app/);
      assert.strictEqual(
        (yield* criar(ThreadId.make("thread:novo")).pipe(Effect.flip))._tag,
        "OrchestratorRestorePendingError",
      );

      // The turn that was running reaches its end, and the queue does not go on after it.
      const now = yield* DateTime.now;
      yield* (yield* EventSink.EventSinkV2).write({
        events: [
          {
            id: EventId.make("event:fim"),
            type: "run.updated",
            threadId,
            runId: aCorrer!.id,
            occurredAt: now,
            payload: { ...aCorrer!, status: "completed", startedAt: now, completedAt: now },
          },
        ],
      });
      yield* orchestrator.resumeQueuedRuns;
      assert.deepStrictEqual(
        (yield* corridas).map(({ status }) => status),
        ["completed", "queued"],
      );

      // Undone, the very same message goes in.
      yield* Effect.promise(() => desistirDaReposicao(daqui.pasta));
      yield* escrever("depois-de-repor");
      assert.strictEqual((yield* corridas).length, 3);
    }).pipe(Effect.provide(servidor));
  }).pipe(Effect.scoped),
);
