// JOCA: TAREFAS
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import * as ServerConfig from "../../config.ts";
import * as SqlitePersistence from "../../persistence/Sqlite.ts";
import { lerSemeadas, listarRotinas, pastaDoJoca } from "../assistente/rotinas/ficheiros.ts";
import { comAssistenteDeTeste } from "../assistentes/testkit.ts";
import {
  desligarLigacao,
  registarAnulador,
  guardarLigacao,
  idDaLigacao,
  lerLigacao,
  ligacaoVisivel,
  SEGREDO_DAS_TAREFAS,
} from "./ligacao.ts";
import { arrancarTarefas, FICHEIRO_DA_SEMENTE, passarSemente } from "./semente.ts";

const ID = idDaLigacao("Gestor", "https://tarefas.example.com/api/v1");

const SEMENTE = [
  '{"nome":"Gestor","endereco":"https://tarefas.example.com/api/v1",',
  '"tipoAntigo":"gestor-antigo","comandos":["gestor-tarefas"]}',
].join("");

/** A routine as the old version saved it, with one task already brought. */
const ROTINA = [
  '{"versao":1,"id":"rot-1","preset":"gestor-antigo",',
  '"check":{"kind":"gestor-antigo","overdue":false},"stopWhen":null,"maxPerHour":6,',
  '"confirmedAt":"2026-12-01T09:00:00.000Z","estado":null,"disparos":[],"totalDisparos":0,',
  '"parada":false,"ultimo":null,"bloqueio":null,"entregues":["gestor-antigo:01:todo"]}',
].join("");

const correr = <A, E>(
  body: Effect.Effect<
    A,
    E,
    | ServerSecretStore.ServerSecretStore
    | ServerConfig.ServerConfig
    | SqlClient.SqlClient
    | FileSystem.FileSystem
    | Path.Path
    | SecureRandom.SecureRandom
  >,
) =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const baseDir = yield* fileSystem.makeTempDirectoryScoped({ prefix: "joca-semente-test-" });
    // An empty home, so no token of this machine is ever read.
    const casa = yield* fileSystem.makeTempDirectoryScoped({ prefix: "joca-casa-test-" });
    return yield* body.pipe(
      Effect.provide(
        ServerSecretStore.layer.pipe(
          Layer.provideMerge(ServerConfig.layerTest(baseDir, baseDir)),
          Layer.merge(SqlitePersistence.layerMemory),
          Layer.provideMerge(SecureRandom.layerWebCrypto),
        ),
      ),
      Effect.provideService(HostProcess.HomeDirectory, casa),
    );
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

/** An install of the old version: one routine, one permission for always, and the seed. */
const instalacaoAntiga = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { baseDir } = yield* ServerConfig.ServerConfig;
  const rotinas = yield* pastaDoJoca("rotinas");
  yield* fileSystem.makeDirectory(rotinas, { recursive: true });
  yield* fileSystem.writeFileString(path.join(rotinas, "rot-1.json"), ROTINA);
  yield* fileSystem.writeFileString(
    path.join(rotinas, "semeadas.json"),
    '{"versao":1,"semeadas":["workers","gestor-antigo"]}',
  );
  const semente = path.join(baseDir, FICHEIRO_DA_SEMENTE);
  yield* fileSystem.writeFileString(semente, SEMENTE);
  const { assistantId } = yield* comAssistenteDeTeste();
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    INSERT INTO assistant_permissions (
      permission_id, assistant_id, capability, target, effect, source, granted_by, granted_at
    ) VALUES (
      'p1', ${assistantId}, 'access', 'connection:gestor-antigo', 'allow', 'request', 'x', 'x'
    )
  `;
  return semente;
});

const rotinaMigrada = Effect.gen(function* () {
  const [rotina] = yield* listarRotinas;
  assert.deepStrictEqual(
    [rotina?.preset, rotina?.check, rotina?.entregues],
    ["tasks", { kind: "tasks", overdue: false }, ["tasks:01:todo"]],
  );
  assert.deepStrictEqual((yield* lerSemeadas).semeadas, ["workers", "tasks"]);
});

const passouTudo = Effect.gen(function* () {
  yield* rotinaMigrada;
  const sql = yield* SqlClient.SqlClient;
  assert.deepStrictEqual(
    yield* sql`SELECT target FROM assistant_permissions WHERE revoked_at IS NULL`,
    [{ target: `connection:${ID}` }],
  );
  const ligacao = Option.getOrThrow(yield* lerLigacao);
  assert.deepStrictEqual(
    [ligacao.nome, ligacao.endereco, ligacao.ficha],
    ["Gestor", "https://tarefas.example.com/api/v1", "ficha-de-teste"],
  );
  assert.deepStrictEqual(ligacaoVisivel(), {
    id: ID,
    nome: "Gestor",
    dominio: "tarefas.example.com",
    comandos: ["gestor-tarefas"],
  });
});

const fichaGuardada = Effect.flatMap(ServerSecretStore.ServerSecretStore, (cofre) =>
  cofre.set("joca-gestor-antigo-token", new TextEncoder().encode("ficha-de-teste")),
);

it.effect("moves an old install to a connection once and takes the seed away", () =>
  correr(
    Effect.gen(function* () {
      yield* fichaGuardada;
      const semente = yield* instalacaoAntiga;
      yield* arrancarTarefas;
      yield* passouTudo;
      assert.isFalse(yield* (yield* FileSystem.FileSystem).exists(semente));
      yield* arrancarTarefas;
      yield* passouTudo;
    }),
  ),
);

it.effect("takes the address, the tokens and the permissions away on disconnect", () =>
  correr(
    Effect.gen(function* () {
      yield* fichaGuardada;
      yield* instalacaoAntiga;
      yield* arrancarTarefas;
      yield* desligarLigacao;
      const cofre = yield* ServerSecretStore.ServerSecretStore;
      assert.isTrue(Option.isNone(yield* lerLigacao));
      assert.isUndefined(ligacaoVisivel());
      assert.isTrue(Option.isNone(yield* cofre.get("joca-gestor-antigo-token")));
      const sql = yield* SqlClient.SqlClient;
      assert.deepStrictEqual(
        yield* sql`SELECT target FROM assistant_permissions WHERE revoked_at IS NULL`,
        [],
      );
    }),
  ),
);

it.effect("keeps the seed when it stops halfway, and finishes on the next start", () =>
  correr(
    Effect.gen(function* () {
      yield* fichaGuardada;
      const semente = yield* instalacaoAntiga;
      // The permissions cannot be moved: the routines already are, the connection is not made.
      const sql = yield* SqlClient.SqlClient;
      yield* sql`ALTER TABLE assistant_permissions RENAME TO assistant_permissions_away`;
      yield* passarSemente;
      const fileSystem = yield* FileSystem.FileSystem;
      assert.isTrue(yield* fileSystem.exists(semente));
      assert.isTrue(Option.isNone(yield* lerLigacao));
      yield* rotinaMigrada;
      yield* sql`ALTER TABLE assistant_permissions_away RENAME TO assistant_permissions`;
      yield* arrancarTarefas;
      yield* passouTudo;
      assert.isFalse(yield* fileSystem.exists(semente));
    }),
  ),
);

it.effect("changes nothing while the old token is nowhere", () =>
  correr(
    Effect.gen(function* () {
      const semente = yield* instalacaoAntiga;
      yield* passarSemente;
      assert.isTrue(yield* (yield* FileSystem.FileSystem).exists(semente));
      assert.isTrue(Option.isNone(yield* lerLigacao));
      const [rotina] = yield* listarRotinas;
      assert.strictEqual(rotina?.check.kind, "unconnected");
    }),
  ),
);

it.effect("never moves a connection to another address, nor lets an old permission follow", () =>
  correr(
    Effect.gen(function* () {
      const ligar = (endereco: string, comandos?: ReadonlyArray<string>) =>
        guardarLigacao({ nome: "Gestor", endereco, ficha: "ficha-de-teste", comandos });
      const daqui = "https://tarefas.example.com/api/v1";
      const dali = "https://outro.example.com/api/v1";
      yield* ligar(daqui, ["gestor-tarefas"]);
      const recusado = yield* ligar(dali).pipe(Effect.flip);
      assert.include(recusado.message, "tarefas.example.com");
      assert.include(recusado.message, "disconnect it first");
      // A new token for the same address is fine.
      yield* guardarLigacao({ ficha: "ficha-nova" });
      const ligacao = Option.getOrThrow(yield* lerLigacao);
      assert.deepStrictEqual([ligacao.endereco, ligacao.ficha], [daqui, "ficha-nova"]);

      const { assistantId } = yield* comAssistenteDeTeste();
      const sql = yield* SqlClient.SqlClient;
      yield* sql`
        INSERT INTO assistant_permissions (
          permission_id, assistant_id, capability, target, effect, source, granted_by, granted_at
        ) VALUES (
          'p1', ${assistantId}, 'access', ${`connection:${ID}`}, 'allow', 'request', 'x', 'x'
        )
      `;
      // The permission service ends what was asked for this connection, and for no other.
      const anulados: Array<ReadonlyArray<string>> = [];
      const tirar = registarAnulador((alvos) => Effect.sync(() => void anulados.push(alvos)));
      yield* desligarLigacao.pipe(Effect.ensuring(Effect.sync(tirar)));
      yield* ligar(dali);
      assert.deepStrictEqual(anulados, [[`connection:${ID}`, `tasks-write:${ID}`]]);
      assert.deepStrictEqual(
        yield* sql`SELECT target FROM assistant_permissions WHERE revoked_at IS NULL`,
        [],
      );
      assert.deepStrictEqual(ligacaoVisivel()?.dominio, "outro.example.com");
      // The programs come back with their own address only.
      assert.deepStrictEqual(ligacaoVisivel()?.comandos, []);
      yield* desligarLigacao;
      yield* ligar(daqui);
      assert.deepStrictEqual(ligacaoVisivel()?.comandos, ["gestor-tarefas"]);
      yield* desligarLigacao;
    }),
  ),
);

it.effect("names a connection by its name and address, and keeps the one already saved", () =>
  correr(
    Effect.gen(function* () {
      const ligar = (nome: string, dominio: string) =>
        guardarLigacao({ nome, endereco: `https://${dominio}/v1`, ficha: "ficha-de-teste" });
      const ids: Array<string> = [];
      // A name with no Latin letters, and one far too long.
      for (const nome of ["タスク", "Gestor", "g".repeat(60)]) {
        for (const dominio of ["a.example.com", "b.example.com"]) {
          ids.push((yield* ligar(nome, dominio)).id);
          yield* desligarLigacao;
        }
      }
      assert.strictEqual(new Set(ids).size, 6);
      for (const id of ids) assert.match(id, /^tasks-[a-z0-9-]{1,34}$/);

      // One saved before the address was part of it.
      const cofre = yield* ServerSecretStore.ServerSecretStore;
      yield* cofre.set(
        SEGREDO_DAS_TAREFAS,
        new TextEncoder().encode(
          '{"versao":1,"id":"tasks-gestor","nome":"Gestor","endereco":"https://a.example.com/v1","ficha":"x"}',
        ),
      );
      assert.strictEqual((yield* guardarLigacao({ ficha: "ficha-nova" })).id, "tasks-gestor");
      yield* desligarLigacao;
    }),
  ),
);

it.effect("disconnecting takes no credential of an account of the app", () =>
  correr(
    Effect.gen(function* () {
      const cofre = yield* ServerSecretStore.ServerSecretStore;
      const guardar = (nome: string) => cofre.set(nome, new TextEncoder().encode("segredo"));
      yield* guardar("joca-github-token");
      yield* guardar("joca-gestor-token");
      yield* guardarLigacao({
        nome: "Gestor GitHub",
        endereco: "https://tarefas.example.com/v1",
        ficha: "ficha-de-teste",
      });
      yield* desligarLigacao;
      assert.isTrue(Option.isSome(yield* cofre.get("joca-github-token")));
      assert.isTrue(Option.isNone(yield* cofre.get("joca-gestor-token")));
    }),
  ),
);

it.effect("connects one at a time", () =>
  correr(
    Effect.gen(function* () {
      const ligar = (dominio: string) =>
        guardarLigacao({
          nome: "Gestor",
          endereco: `https://${dominio}/v1`,
          ficha: "ficha-de-teste",
        }).pipe(Effect.exit);
      // Two answers at once: the second meets the address the first connected, and is refused.
      const fins = yield* Effect.all([ligar("a.example.com"), ligar("b.example.com")], {
        concurrency: 2,
      });
      assert.lengthOf(fins.filter(Exit.isSuccess), 1);
      yield* desligarLigacao;
    }),
  ),
);

it.effect("takes the old version's token away with the connection it belongs to", () =>
  correr(
    Effect.gen(function* () {
      const cofre = yield* ServerSecretStore.ServerSecretStore;
      const guardada = (nome: string) => cofre.get(nome).pipe(Effect.map(Option.isSome));
      const antigas = ["joca-gestor-token", "joca-conexao-token", "joca-outro-token"];
      for (const nome of antigas) {
        yield* cofre.set(nome, new TextEncoder().encode("ficha-velha"));
      }
      // No seed: the person connected it by hand.
      yield* guardarLigacao({
        nome: "Conexao",
        endereco: "https://gestor.example.com/api/v1",
        ficha: "ficha-de-teste",
      });
      assert.isTrue(yield* guardada("joca-gestor-token"));
      yield* desligarLigacao;
      assert.deepStrictEqual(yield* Effect.forEach(antigas, guardada), [false, true, true]);
    }),
  ),
);

/** A seed like `SEMENTE` with some fields changed. */
const escreverSemente = (mudar: Readonly<Record<string, unknown>>) =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { baseDir } = yield* ServerConfig.ServerConfig;
    yield* fileSystem.writeFileString(
      path.join(baseDir, FICHEIRO_DA_SEMENTE),
      JSON.stringify({
        nome: "Gestor",
        endereco: "https://tarefas.example.com/api/v1",
        tipoAntigo: "gestor-antigo",
        ...mudar,
      }),
    );
  });

it.effect("takes the token from a small ordinary file only", () =>
  correr(
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { baseDir } = yield* ServerConfig.ServerConfig;
      const escrever = (nome: string, texto: string) => {
        const ficheiro = path.join(baseDir, nome);
        return fileSystem.writeFileString(ficheiro, texto).pipe(Effect.as(ficheiro));
      };
      const certo = yield* escrever("ficha", "ficha-de-teste");
      const atalho = path.join(baseDir, "atalho");
      yield* fileSystem.symlink(certo, atalho).pipe(Effect.ignore);
      const grande = yield* escrever("grande", `ficha-de-teste${" ".repeat(4096)}`);
      const passar = (fichaEm: string) =>
        escreverSemente({ fichaEm }).pipe(
          Effect.andThen(passarSemente),
          Effect.andThen(lerLigacao),
          Effect.map(Option.isSome),
        );
      for (const ficheiro of [atalho, grande, baseDir]) {
        assert.isFalse(yield* passar(ficheiro), ficheiro);
      }
      assert.isTrue(yield* passar(certo));
      yield* desligarLigacao;
    }),
  ),
);

it.effect("refuses a seed that names a system program or another account", () =>
  correr(
    Effect.gen(function* () {
      yield* fichaGuardada;
      yield* instalacaoAntiga;
      for (const mudar of [
        ...["bash", "sh", "rm", "node", "python3", "powershell", "cmd", "curl", "osascript"].map(
          (programa) => ({ comandos: ["gestor-tarefas", programa] }),
        ),
        { tipoAntigo: "gmail" },
        { tipoAntigo: "email" },
      ]) {
        yield* escreverSemente(mudar);
        yield* passarSemente;
        assert.isTrue(Option.isNone(yield* lerLigacao), JSON.stringify(mudar));
      }
    }),
  ),
);

it.effect("leaves the permissions of an account that was not the task service", () =>
  correr(
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { baseDir } = yield* ServerConfig.ServerConfig;
      const fichaEm = path.join(baseDir, "ficha");
      yield* fileSystem.writeFileString(fichaEm, "ficha-de-teste");
      const { assistantId } = yield* comAssistenteDeTeste();
      const sql = yield* SqlClient.SqlClient;
      // An account of the person's, such as an API key: nothing says it was a task service.
      yield* sql`
        INSERT INTO assistant_permissions (
          permission_id, assistant_id, capability, target, effect, source, granted_by, granted_at
        ) VALUES (
          'p1', ${assistantId}, 'access', 'connection:trabalho', 'allow', 'request', 'x', 'x'
        )
      `;
      yield* escreverSemente({ tipoAntigo: "trabalho", fichaEm });
      yield* passarSemente;
      assert.isTrue(Option.isSome(yield* lerLigacao));
      assert.deepStrictEqual(
        yield* sql`SELECT target FROM assistant_permissions WHERE revoked_at IS NULL`,
        [{ target: "connection:trabalho" }],
      );
      yield* desligarLigacao;
    }),
  ),
);
