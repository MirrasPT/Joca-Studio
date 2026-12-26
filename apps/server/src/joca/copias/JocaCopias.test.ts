// oxlint-disable effecttsgo/node-builtin-import -- The backup is real files.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { afterEach, assert, beforeEach, it } from "@effect/vitest";
import { AssistantId, type JocaBackupPlace, ThreadId, WS_METHODS } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as ServerConfig from "../../config.ts";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import * as SqlitePersistence from "../../persistence/Sqlite.ts";
import * as ServerSettings from "../../serverSettings.ts";
import * as JocaAvisos from "../assistente/rotinas/avisos/JocaAvisos.ts";
import { fazerPacote, fonteDaCopia, listarDaFonte } from "../assistentes/pacote.ts";
import type { KDF_DA_FRASE } from "../cofre/recuperacao/frase.ts";
import { CARTAO_DE_TESTE, mostraSegredo, SEGREDOS_DE_TESTE } from "../cofre/testkit.ts";
import { aplicarReposicao, type PastasDaReposicao } from "./arranque.ts";
import { destinoDe } from "./assistentes.ts";
import { escreverCopia, EXTENSAO } from "./formato.ts";
import { aoRetomar, guardarParaORetomar } from "./espera.ts";
import { dizerAoFio, layer as layerGuardados } from "./guardados.ts";
import { pararTudoDeTeste } from "./parar.testkit.ts";
import { retomar, soltarFilasEsquecidas } from "./retomar.ts";
import { recusaDoPedido } from "./travao.ts";
import { ErroDeCopia, registarSeccao } from "./seccoes.ts";
import { fazerRecebidas } from "./recebidas.ts";
import {
  criarBase,
  dbDe,
  donoDaBase,
  fazerRede,
  type MaquinaDeTeste,
  mudarDeCasa,
  tudoEm,
} from "./testkit.ts";

let raiz: string;
beforeEach(async () => {
  raiz = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "joca-copias-"));
});
afterEach(() => NodeFSP.rm(raiz, { recursive: true, force: true }));

const CHAVE_TOTP = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
const VALORES = [
  ...SEGREDOS_DE_TESTE,
  "4242 4242 4242 4242",
  "7391-pin",
  "chave-api-ficticia-123",
  "Rua Inventada 12",
  "299999990",
  CHAVE_TOTP,
];
const pasta = (nome: string) => NodePath.join(raiz, nome);
const naoTem = (texto: string, valores: ReadonlyArray<string>) => {
  for (const valor of valores) assert.isFalse(mostraSegredo(texto, valor), "a secret by value");
};

const encher = Effect.fn("encher")(function* ({ cofre }: MaquinaDeTeste) {
  yield* cofre.executar({
    op: "guardar",
    origin: "https://loja.test",
    username: "maria",
    password: "Hunter2-Teste",
  });
  yield* cofre.juntarCartao(CARTAO_DE_TESTE);
  const sites = ["loja.test"];
  yield* cofre.guardarItem({ kind: "totp", label: "Loja", sites, secret: CHAVE_TOTP });
  yield* cofre.guardarItem({ kind: "pin", label: "Porta", sites, secret: "7391-pin" });
  yield* cofre.guardarItem({
    kind: "apiKey",
    label: "API",
    sites,
    secret: "chave-api-ficticia-123",
  });
  yield* cofre.guardarItem({
    kind: "personal",
    label: "Eu",
    sites,
    personal: { address: "Rua Inventada 12", nif: "299999990" },
  });
});

const criarFrase = Effect.fn("criarFrase")(function* ({ cofre, provar }: MaquinaDeTeste) {
  const frase = yield* cofre.comecarRecuperacao({
    language: "pt",
    proof: yield* provar("recovery"),
  });
  yield* cofre.confirmarRecuperacao({
    requestId: frase.requestId,
    words: frase.confirm.map((posicao) => frase.words[posicao - 1]!),
  });
  return frase.words.join(" ");
});

const conteudo = Effect.fn("conteudo")(function* ({ cofre }: MaquinaDeTeste) {
  const { logins, cards, items } = yield* cofre.estado;
  return { logins, cards, items };
});

it.effect("with only the phrase, a new machine gets the vault and the conversations back", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(Date.parse("2026-12-22T10:00:00.000Z"));
    const rede = fazerRede();
    const destino = pasta("disco");
    yield* Effect.promise(() => NodeFSP.mkdir(destino));
    yield* criarBase(pasta("velha"), "velha");
    const velha = yield* rede.ligar("velha", pasta("velha"));
    yield* encher(velha);
    const lugarVelho: JocaBackupPlace = { environmentId: velha.id, folderRef: destino };
    yield* velha.copias.configurar({ destination: lugarVelho });

    // Without a phrase nobody could open the copy: it says so instead of writing one.
    const semFrase = yield* velha.copias.fazer({ requestId: "r0" });
    assert.strictEqual(semFrase.run?.errorCode, "noPhrase");
    assert.strictEqual(velha.avisos.length, 1);

    const frase = yield* criarFrase(velha);
    const feita = yield* velha.copias.fazer({ requestId: "r1" });
    assert.strictEqual(feita.run?.state, "done");
    assert.strictEqual(velha.avisos[0]!.status, "seen");
    yield* Effect.promise(async () => {
      naoTem(await tudoEm(destino), [...VALORES, frase]);
      naoTem(await tudoEm(pasta("velha")), [...VALORES, frase]);
      await NodeFSP.rm(pasta("velha"), { recursive: true, force: true });
    });

    yield* criarBase(pasta("nova"), "nova");
    const nova = yield* rede.ligar("nova", pasta("nova"));
    const lugar: JocaBackupPlace = { environmentId: nova.id, folderRef: destino };
    const { copies } = yield* nova.copias.listar(lugar);
    assert.strictEqual(copies.length, 1);
    const backupRef = copies[0]!.ref;

    const outra = "abacate abacate abacate abacate abacate abacate";
    const errada = yield* nova.copias
      .abrir({ backupRef, requestId: "a0", phrase: `${outra} ${outra}` })
      .pipe(Effect.flip);
    assert.strictEqual(errada.code, "phrase");
    assert.deepStrictEqual(yield* conteudo(nova), { logins: 0, cards: 0, items: 0 });

    const aberta = yield* nova.copias.abrir({ backupRef, requestId: "a1", phrase: frase });
    assert.deepStrictEqual(
      aberta.sections.map(({ id, known }) => [id, known]),
      [
        ["cofre", true],
        ["conversas", true],
        ["assistentes", true],
      ],
    );
    // Opening shows what is there and changes nothing.
    assert.deepStrictEqual(yield* conteudo(nova), { logins: 0, cards: 0, items: 0 });
    const proof = aberta.needsProof ? yield* nova.provar("restore", "a1") : undefined;
    const reposta = yield* nova.copias.repor({ backupRef, requestId: "a1", replace: true, proof });
    assert.isTrue(reposta.restartNeeded);
    // All three parts wait for the start: the vault too.
    assert.deepStrictEqual(yield* conteudo(nova), { logins: 0, cards: 0, items: 0 });

    assert.strictEqual(yield* arrancarDeNovo(nova.baseDir), "reposta");
    assert.strictEqual(donoDaBase(nova.baseDir), "velha");

    const reiniciada = yield* rede.ligar("nova", pasta("nova"));
    assert.deepStrictEqual(yield* conteudo(reiniciada), { logins: 1, cards: 1, items: 4 });
    const login = yield* reiniciada.cofre.executar({
      op: "paraPreencher",
      origin: "https://loja.test",
    });
    assert.include(JSON.stringify(login), "Hunter2-Teste");
    naoTem(yield* Effect.promise(() => tudoEm(pasta("nova"))), [...VALORES, frase]);
    // "chave" is one of the 2048 words a phrase may draw, and the app's own notice says it.
    const registos = rede.logs.join("\n").replace("guardou a chave de API", "");
    naoTem(registos, [...VALORES, frase, ...frase.split(" ").map((p) => ` ${p} `)]);
  }),
);

it.effect("refuses a copy somebody changed and leaves the vault here as it was", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(Date.parse("2026-12-22T10:00:00.000Z"));
    const rede = fazerRede();
    const destino = pasta("disco");
    yield* Effect.promise(() => NodeFSP.mkdir(destino));
    yield* criarBase(pasta("casa"), "casa");
    const maquina = yield* rede.ligar("casa", pasta("casa"));
    yield* encher(maquina);
    const frase = yield* criarFrase(maquina);
    const lugar: JocaBackupPlace = { environmentId: maquina.id, folderRef: destino };
    yield* maquina.copias.configurar({ destination: lugar, keep: 2 });
    for (const requestId of ["r1", "r2", "r3"]) {
      yield* TestClock.adjust("1 hour");
      const { run } = yield* maquina.copias.fazer({ requestId });
      assert.strictEqual(run?.state, "done");
    }
    const { copies } = yield* maquina.copias.listar(lugar);
    assert.strictEqual(copies.length, 2);
    const backupRef = copies[0]!.ref;

    // The one here changes after the copy: restoring it needs the owner.
    yield* maquina.cofre.guardarItem({ kind: "pin", label: "Novo", sites: [], secret: "0000-pin" });
    const antes = yield* conteudo(maquina);
    const aberta = yield* maquina.copias.abrir({ backupRef, requestId: "a1", phrase: frase });
    assert.isTrue(aberta.needsProof);
    const semProva = yield* maquina.copias
      .repor({ backupRef, requestId: "a1", replace: true })
      .pipe(Effect.flip);
    assert.strictEqual(semProva._tag, "JocaVaultError");
    assert.deepStrictEqual(yield* conteudo(maquina), antes);

    const ficheiro = NodePath.join(destino, backupRef.name);
    const bytes = yield* Effect.promise(() => NodeFSP.readFile(ficheiro));
    for (const posicao of [40, Math.floor(bytes.length / 2), bytes.length - 3]) {
      const mexida = Buffer.from(bytes);
      mexida[posicao]! ^= 1;
      yield* Effect.promise(() => NodeFSP.writeFile(ficheiro, mexida));
      const falha = yield* maquina.copias
        .abrir({ backupRef, requestId: `m${posicao}`, phrase: frase })
        .pipe(Effect.flip);
      assert.include(["damaged", "phrase"], falha.code);
    }
    assert.deepStrictEqual(yield* conteudo(maquina), antes);
  }),
);

it.effect("undoes the vault when a later section cannot be restored", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(Date.parse("2026-12-22T10:00:00.000Z"));
    const rede = fazerRede();
    const destino = pasta("disco");
    yield* Effect.promise(() => NodeFSP.mkdir(destino));
    yield* criarBase(pasta("casa"), "casa");
    // Another area's section, restored after the vault and the conversations.
    yield* Effect.acquireRelease(
      Effect.sync(() =>
        registarSeccao({
          id: "teste",
          versao: 1,
          soEmMemoria: false,
          medir: async () => ({ itens: 0, bytes: 0 }),
          exportar: async () => ({ itens: 0, ficheiros: [] }),
          verificar: async () => ({
            substitui: false,
            preparar: () => Promise.reject(new ErroDeCopia("falhou", "Disk full.")),
          }),
        }),
      ),
      (largar) => Effect.sync(largar),
    );
    const maquina = yield* rede.ligar("casa", pasta("casa"));
    yield* encher(maquina);
    const frase = yield* criarFrase(maquina);
    const lugar: JocaBackupPlace = { environmentId: maquina.id, folderRef: destino };
    yield* maquina.copias.configurar({ destination: lugar });
    yield* maquina.copias.fazer({ requestId: "r1" });
    yield* maquina.cofre.guardarItem({ kind: "pin", label: "Novo", sites: [], secret: "0000-pin" });
    const antes = yield* conteudo(maquina);
    const { copies } = yield* maquina.copias.listar(lugar);
    const backupRef = copies[0]!.ref;
    yield* maquina.copias.abrir({ backupRef, requestId: "a1", phrase: frase });
    const proof = yield* maquina.provar("restore", "a1");
    yield* maquina.copias
      .repor({ backupRef, requestId: "a1", replace: true, proof })
      .pipe(Effect.flip);
    assert.deepStrictEqual(yield* conteudo(maquina), antes);
    assert.isFalse((yield* maquina.copias.estado).restartPending);
    assert.strictEqual(donoDaBase(pasta("casa")), "casa");
  }),
);

it.effect("keeps the daily copy on a linked machine, which cannot open it", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(Date.parse("2026-12-22T10:00:00.000Z"));
    const rede = fazerRede();
    yield* criarBase(pasta("casa"), "casa");
    const casa = yield* rede.ligar("casa", pasta("casa"));
    const servidor = yield* rede.ligar("servidor", pasta("servidor"));
    yield* encher(casa);
    const frase = yield* criarFrase(casa);
    yield* casa.copias.configurar({
      destination: { environmentId: servidor.id, folderRef: null },
    });
    yield* casa.copias.varrer;
    assert.strictEqual((yield* casa.copias.estado).run?.state, "done");
    const primeira = (yield* casa.copias.estado).lastSuccessAt;
    yield* TestClock.adjust("23 hours");
    yield* casa.copias.varrer;
    assert.strictEqual((yield* casa.copias.estado).lastSuccessAt, primeira);

    // The link goes down for the next one: one notice, not one an hour.
    rede.cortar = () => "pedido";
    for (let hora = 0; hora < 3; hora += 1) {
      yield* TestClock.adjust("2 hours");
      yield* casa.copias.varrer;
    }
    assert.strictEqual((yield* casa.copias.estado).run?.errorCode, "destination");
    assert.strictEqual(casa.avisos.length, 1);
    rede.cortar = () => "nada";

    naoTem(yield* Effect.promise(() => tudoEm(pasta("servidor"))), [...VALORES, frase]);
    const lugar: JocaBackupPlace = { environmentId: servidor.id, folderRef: null };
    const { copies } = yield* casa.copias.listar(lugar);
    const aberta = yield* casa.copias.abrir({
      backupRef: copies[0]!.ref,
      requestId: "a1",
      phrase: frase,
    });
    assert.strictEqual(aberta.sections[0]?.items, 6);
  }),
);

it.effect("another machine gets neither the key nor the hand on somebody else's copies", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(Date.parse("2026-12-22T10:00:00.000Z"));
    const rede = fazerRede();
    yield* criarBase(pasta("casa"), "casa");
    const casa = yield* rede.ligar("casa", pasta("casa"));
    const servidor = yield* rede.ligar("servidor", pasta("servidor"));
    yield* encher(casa);
    yield* criarFrase(casa);
    const lugar: JocaBackupPlace = { environmentId: servidor.id, folderRef: null };
    yield* casa.copias.configurar({ destination: lugar });
    yield* casa.copias.fazer({ requestId: "r1" });
    const { copies } = yield* casa.copias.listar(lugar);
    assert.strictEqual(copies.length, 1);
    const daCasa = (yield* casa.cofre.estado).machineKey!;
    const chaveDaCasa = yield* casa.cofre.executar({ op: "chaveDeCopia" });
    assert.isTrue(chaveDaCasa.ok);

    // Through the link not even the vault machine's own signature takes that key.
    yield* casa.cofre.executarDeFora({ op: "chaveDeCopia" }, daCasa).pipe(Effect.flip);

    // The vault goes to `servidor`, which has no reason of its own to refuse the key of `casa`.
    yield* mudarDeCasa(casa, servidor);
    const intruso = rede.intruso();
    const pedida = yield* intruso.pedir(servidor, "cofre", {
      op: "chaveDeCopia",
      ambiente: casa.id,
      maquina: daCasa,
    });
    assert.isTrue(pedida.ok);
    const chaveDe = (resposta: unknown) => (resposta as { valor: { chave: string } }).valor.chave;
    assert.notStrictEqual(chaveDe(pedida), chaveDe(chaveDaCasa));
    assert.strictEqual(
      chaveDe(yield* casa.cofre.executar({ op: "chaveDeCopia" })),
      chaveDe(chaveDaCasa),
    );

    const nome = copies[0]!.ref.name;
    assert.deepStrictEqual(yield* intruso.pedir(servidor, "copia", { op: "apagar", nome }), {
      erro: "destino",
    });
    assert.strictEqual((yield* casa.copias.listar(lugar)).copies.length, 1);
  }),
);

it("a machine sends what it announced, within a limit of its own and one for all", async () => {
  const GIB = 1024 ** 3;
  const receber = fazerRecebidas(pasta("recebidas"), async () => 10 * GIB);
  const quem = (n: number) => n.toString(16).padStart(64, "0");
  const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const comecar = (n: number, tamanho: number) =>
    receber({ op: "comecar", id: id(n), tamanho }, quem(n));

  assert.deepStrictEqual(await comecar(1, 10), {});
  const dados = Buffer.alloc(20).toString("base64");
  const juntar = { op: "juntar", id: id(1), posicao: 0, dados } as const;
  assert.deepStrictEqual(await receber(juntar, quem(1)), { erro: "estragada" });
  const certo = { ...juntar, dados: Buffer.alloc(10).toString("base64") };
  assert.deepStrictEqual(await receber(certo, quem(2)), { erro: "estragada" });
  assert.deepStrictEqual(await receber(certo, quem(1)), {});

  // One machine: a quarter of the disk. All of them, with keys made on the spot: half.
  assert.deepStrictEqual(await comecar(1, 3 * GIB), { erro: "espaco" });
  assert.deepStrictEqual(await comecar(1, 2 * GIB), {});
  assert.deepStrictEqual(await comecar(2, 2 * GIB), {});
  assert.deepStrictEqual(await comecar(3, 2 * GIB), { erro: "espaco" });
  for (let n = 3; n <= 20; n += 1) assert.deepStrictEqual(await comecar(n, 10), {});
  assert.deepStrictEqual(await comecar(21, 10), { erro: "espaco" });
});

it.effect(
  "a vault that moved keeps its old copies, and the owner knows, until it has a new one",
  () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(Date.parse("2026-12-22T10:00:00.000Z"));
      const rede = fazerRede();
      const [discoVelho, discoNovo] = [pasta("disco-velho"), pasta("disco-novo")];
      yield* Effect.promise(() => NodeFSP.mkdir(discoVelho).then(() => NodeFSP.mkdir(discoNovo)));
      yield* criarBase(pasta("velha"), "velha");
      yield* criarBase(pasta("nova"), "nova");
      const velha = yield* rede.ligar("velha", pasta("velha"));
      const nova = yield* rede.ligar("nova", pasta("nova"));
      yield* encher(velha);
      const phrase = yield* criarFrase(velha);
      const daVelha: JocaBackupPlace = { environmentId: velha.id, folderRef: discoVelho };
      yield* velha.copias.configurar({ destination: daVelha, keep: 1 });
      yield* velha.copias.fazer({ requestId: "antes" });
      const comCofre = (yield* velha.copias.listar(daVelha)).copies[0]!.ref;
      yield* mudarDeCasa(velha, nova);

      const nomes = velha.copias
        .listar(daVelha)
        .pipe(Effect.map(({ copies }) => copies.map(({ ref }) => ref.name)));
      for (const requestId of ["d1", "d2"]) {
        yield* TestClock.adjust("1 day");
        yield* velha.copias.fazer({ requestId });
        yield* nova.copias.varrer;
      }
      assert.include(yield* nomes, comCofre.name);
      assert.strictEqual((yield* nomes).length, 2);
      const aberta = yield* velha.copias.abrir({ backupRef: comCofre, requestId: "a1", phrase });
      assert.include(
        aberta.sections.map(({ id }) => id),
        "cofre",
      );
      // One notice for the move, not one each time it looks.
      assert.strictEqual(nova.avisos.length, 1);
      assert.include(nova.avisos[0]!.title, "ainda não tem cópia");

      yield* nova.copias.configurar({
        destination: { environmentId: nova.id, folderRef: discoNovo },
      });
      yield* nova.copias.varrer;
      assert.strictEqual((yield* nova.copias.estado).run?.state, "done");
      assert.strictEqual(nova.avisos[0]!.status, "seen");
      yield* TestClock.adjust("1 day");
      yield* velha.copias.fazer({ requestId: "d3" });
      assert.notInclude(yield* nomes, comCofre.name);
      assert.strictEqual((yield* nomes).length, 1);
    }),
);

const escrever = async (ficheiro: string, texto: string) => {
  await NodeFSP.mkdir(NodePath.dirname(ficheiro), { recursive: true });
  await NodeFSP.writeFile(ficheiro, texto);
};

/** Every file and empty folder under the data folder that a copy is meant to bring back. */
const doAssistentes = async (baseDir: string): Promise<Record<string, string>> => {
  const tudo: Record<string, string> = {};
  const andar = async (caminho: string): Promise<void> => {
    const noDisco = NodePath.join(baseDir, ...caminho.split("/"));
    const info = await NodeFSP.lstat(noDisco).catch(() => null);
    if (info?.isFile() === true) tudo[caminho] = await NodeFSP.readFile(noDisco, "base64");
    if (info?.isDirectory() !== true) return;
    const nomes = await NodeFSP.readdir(noDisco);
    if (nomes.length === 0) tudo[`${caminho}/`] = "";
    for (const nome of nomes) await andar(`${caminho}/${nome}`);
  };
  for (const nome of ["assistentes", "joca", "memoria", "skills", "userdata/joca-reg"]) {
    await andar(nome);
  }
  return tudo;
};

/** What each restore set aside under that name. */
const guardadosDe = async (baseDir: string, caminho: string): Promise<Array<string>> => {
  const pasta = NodePath.join(baseDir, "userdata", "joca-copias", "antes-da-reposicao");
  const nomes = await NodeFSP.readdir(pasta);
  const lidos = await Promise.all(
    nomes
      .filter((nome) => nome.startsWith("assistentes-"))
      .map((nome) =>
        NodeFSP.readFile(NodePath.join(pasta, nome, caminho), "utf8").catch(() => null),
      ),
  );
  return lidos.filter((texto) => texto !== null);
};

const juntarEmFila = (baseDir: string, filas: ReadonlyArray<readonly [string, string, string]>) => {
  const db = new NodeSqlite.DatabaseSync(dbDe(baseDir));
  const juntar = db.prepare(
    `INSERT INTO orchestration_v2_projection_runs
       (run_id, thread_id, ordinal, provider, status, requested_at, payload_json)
     VALUES (?, ?, ?, 'codex', 'queued', '2026-12-22T09:00:00.000Z', ?)`,
  );
  for (const [ordinal, [id, fio, payload]] of filas.entries())
    juntar.run(id, fio, ordinal, payload);
  db.close();
};

/** One request of «bia» in each state. */
const juntarPedidos = (baseDir: string, estados: ReadonlyArray<string>) => {
  const db = new NodeSqlite.DatabaseSync(dbDe(baseDir));
  const juntar = db.prepare(
    `INSERT INTO assistant_permission_requests (request_id, assistant_id, thread_id, capability,
       target, tool, call_key, description, reason, state, decision, created_at, expires_at)
     VALUES (?, 'bia', 'thread-bia', 'delete', 'files', 'Bash', ?, 'rm', 'permission', ?, ?,
       '2026-12-22T09:00:00.000Z', '2026-12-23T09:00:00.000Z')`,
  );
  for (const estado of estados) {
    juntar.run(estado, estado, estado, /^(?:approved|used)$/.test(estado) ? "once" : null);
  }
  db.close();
};

const estadoDeEspera = (baseDir: string) => {
  const db = new NodeSqlite.DatabaseSync(dbDe(baseDir), { readOnly: true });
  try {
    return {
      parado: db.prepare("SELECT suspended_by AS por FROM assistants_control").get()?.por,
      pedidos: db
        .prepare(
          "SELECT request_id AS id, state FROM assistant_permission_requests ORDER BY request_id",
        )
        .all()
        .map(({ id, state }) => `${id}:${state}`),
      filas: db
        .prepare(
          `SELECT run_id AS id, json_extract(payload_json, '$.queueHeld') AS retida
           FROM orchestration_v2_projection_runs ORDER BY run_id`,
        )
        .all()
        .map(({ id, retida }) => `${id}:${retida === null ? null : retida === 1}`),
    };
  } finally {
    db.close();
  }
};

const juntarRotinaEConversa = (baseDir: string, id: string) => {
  const db = new NodeSqlite.DatabaseSync(dbDe(baseDir));
  db.prepare(
    `INSERT INTO scheduled_tasks (task_id, title, prompt, enabled, schedule_json, project_id,
       thread_mode, workspace_strategy_json, model_selection_json, runtime_mode, interaction_mode,
       created_by, creation_source, created_at, updated_at, last_run_status, run_count, assistant_id)
     VALUES ('t1', 'Ver', 'Vê.', 1, '{"type":"interval","everyMs":3600000}', 'p', 'fresh_session',
       '{"type":"root"}', '{"instanceId":"codex","model":"test"}', 'approval-required', 'default',
       'user', 'web', '2026-12-01T10:00:00.000Z', '2026-12-01T10:00:00.000Z', 'never', 0, ?)`,
  ).run(id);
  db.prepare(
    `INSERT INTO orchestration_v2_projection_messages
       (message_id, thread_id, role, streaming, created_at, updated_at, payload_json)
     VALUES ('m1', ?, 'user', 0, '2026-12-01T10:00:00.000Z', '2026-12-01T10:00:00.000Z',
       '{"text":"Olá."}')`,
  ).run(`thread-${id}`);
  db.close();
};

const juntarAssistente = (baseDir: string, id: string, origem: string, secretaria: string) => {
  const db = new NodeSqlite.DatabaseSync(dbDe(baseDir));
  db.prepare(
    `INSERT INTO assistants (assistant_id, name, state, origin, workspace_root, project_id,
       main_thread_id, created_at, updated_at)
     VALUES (?, ?, 'ready', ?, ?, ?, ?, '2026-12-01T10:00:00.000Z', '2026-12-01T10:00:00.000Z')`,
  ).run(id, id, origem, secretaria, `project-${id}`, `thread-${id}`);
  db.close();
};

const secretarias = (baseDir: string) => {
  const db = new NodeSqlite.DatabaseSync(dbDe(baseDir), { readOnly: true });
  try {
    return db
      .prepare("SELECT assistant_id AS id, workspace_root AS pasta FROM assistants ORDER BY id")
      .all()
      .map(({ id, pasta: onde }) => [id, onde]);
  } finally {
    db.close();
  }
};

/** What the next start of that machine does. */
const arrancarDeNovo = Effect.fnUntraced(function* (baseDir: string) {
  const stateDir = NodePath.join(baseDir, "userdata");
  return yield* aplicarReposicao({
    baseDir,
    stateDir,
    dbPath: dbDe(baseDir),
    attachmentsDir: NodePath.join(stateDir, "attachments"),
    pasta: NodePath.join(stateDir, "joca-copias"),
    plataforma: yield* HostProcess.Platform,
  });
});

it.effect("brings every assistant back in a new data folder, file by file", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(Date.parse("2026-12-22T10:00:00.000Z"));
    const rede = fazerRede();
    const destino = pasta("disco");
    const velha = pasta("velha");
    // A name the copy format refuses, where the system allows one.
    const dificil = (yield* HostProcess.Platform) === "win32" ? "plano.md" : "Plano 2026:27?.md";
    yield* Effect.promise(() => NodeFSP.mkdir(destino));
    yield* criarBase(velha, "velha");
    juntarAssistente(velha, "bia", "created", NodePath.join(velha, "assistentes", "bia"));
    juntarAssistente(velha, "joca", "legacy", NodePath.join(velha, "joca"));
    juntarAssistente(velha, "rui", "created", pasta("noutro-disco"));
    juntarRotinaEConversa(velha, "bia");
    yield* Effect.promise(async () => {
      const em = (...partes: Array<string>) => NodePath.join(velha, ...partes);
      await escrever(em("assistentes", "bia", "INSTRUCOES.md"), "Trata das encomendas.");
      await escrever(em("assistentes", "bia", "memoria", "notas.md"), "Gosta de chá.");
      await escrever(em("assistentes", "bia", ".agents", "skills", "s", "SKILL.md"), "skill");
      await escrever(em("assistentes", "bia", dificil), "plano");
      await NodeFSP.mkdir(em("assistentes", "bia", "caixa vazia"));
      await NodeFSP.symlink(destino, em("assistentes", "bia", "atalho"), "junction");
      await escrever(em("joca", "INSTRUCOES.md"), "Sou o primeiro.");
      await escrever(em("joca", "rotinas", "semeadas.json"), '{"semeadas":["a"]}');
      await escrever(em("joca", "avisos", "avisos.json"), '{"versao":1,"avisos":[{"id":"a1"}]}');
      await escrever(em("memoria", "global.md"), "Mora em Exemplo.");
      await escrever(em("skills", ".aprovadas", "bia.json"), "{}");
      await escrever(em("userdata", "joca-reg", "regras.json"), "{}");
      await escrever(pasta("noutro-disco/INSTRUCOES.md"), "Guardado noutro disco.");
      // What no copy takes.
      await escrever(em("assistentes", ".apagados", "velho", "INSTRUCOES.md"), "apagado");
      await escrever(em("skills", ".espera", "x", "SKILL.md"), "por aprovar");
      await escrever(em("userdata", "secrets", "chave.bin"), "segredo-de-uma-conta");
    });
    const maquina = yield* rede.ligar("velha", velha);
    const frase = yield* criarFrase(maquina);
    yield* maquina.copias.configurar({
      destination: { environmentId: maquina.id, folderRef: destino },
    });

    const antes = yield* maquina.copias.medir;
    const medida = antes.sections.find(({ id }) => id === "assistentes")!;
    assert.strictEqual(medida.items, 3);
    assert.isAbove(medida.sizeBytes, 100);
    assert.strictEqual(antes.skippedLinks, 1);
    assert.include(antes.leftOut, "projectFiles");
    assert.strictEqual((yield* maquina.copias.fazer({ requestId: "r1" })).run?.state, "done");

    const esperado = yield* Effect.promise(() => doAssistentes(velha));
    for (const caminho of Object.keys(esperado)) {
      if (/\.apagados|\.espera|atalho/.test(caminho)) delete esperado[caminho];
    }
    esperado["assistentes/rui/INSTRUCOES.md"] =
      Buffer.from("Guardado noutro disco.").toString("base64");
    // The notices come back marked: the old computer's stay quiet until work is on again.
    esperado["joca/avisos/avisos.json"] = Buffer.from(
      '{"versao":1,"avisos":[{"id":"a1","fromCopy":true}]}',
    ).toString("base64");
    yield* Effect.promise(async () => {
      await NodeFSP.rm(velha, { recursive: true, force: true });
      await NodeFSP.rm(pasta("noutro-disco"), { recursive: true, force: true });
    });

    const nova = pasta("nova");
    yield* criarBase(nova, "nova");
    // A new install already has this one, written by the app itself.
    yield* Effect.promise(() =>
      escrever(NodePath.join(nova, "joca", "rotinas", "semeadas.json"), '{"semeadas":[]}'),
    );
    const outra = yield* rede.ligar("nova", nova);
    const lugar: JocaBackupPlace = { environmentId: outra.id, folderRef: destino };
    const backupRef = (yield* outra.copias.listar(lugar)).copies[0]!.ref;

    // Cut in half: refused, and nothing of it gets written.
    const ficheiro = NodePath.join(destino, backupRef.name);
    const inteira = yield* Effect.promise(() => NodeFSP.readFile(ficheiro));
    yield* Effect.promise(() =>
      NodeFSP.writeFile(ficheiro, inteira.subarray(0, inteira.length / 2)),
    );
    const cortada = yield* outra.copias
      .abrir({ backupRef, requestId: "c0", phrase: frase })
      .pipe(Effect.flip);
    assert.strictEqual(cortada.code, "damaged");
    assert.deepStrictEqual(Object.keys(yield* Effect.promise(() => doAssistentes(nova))), [
      "joca/rotinas/semeadas.json",
    ]);
    yield* Effect.promise(() => NodeFSP.writeFile(ficheiro, inteira));

    const aberta = yield* outra.copias.abrir({ backupRef, requestId: "a1", phrase: frase });
    assert.deepInclude(aberta.sections, {
      id: "assistentes",
      items: 3,
      known: true,
      replaces: false,
    });
    assert.isFalse(aberta.needsProof);
    // One assistant can be taken out of the opened copy, without restoring anything.
    const copia = yield* outra.copias.aberta("a1");
    const pacote = yield* Effect.promise(async () => {
      const fonte = await fonteDaCopia(copia.conteudo);
      assert.deepStrictEqual(await listarDaFonte(fonte), [
        { id: "bia", name: "bia", routines: 1 },
        { id: "joca", name: "joca", routines: 0 },
        { id: "rui", name: "rui", routines: 0 },
      ]);
      return fazerPacote(fonte, AssistantId.make("bia"), {
        app: copia.app,
        ambiente: copia.ambiente,
        maquina: copia.maquina,
      });
    });
    assert.includeMembers(
      pacote.ficheiros.map(({ caminho }) => caminho),
      ["INSTRUCOES.md", "memoria/notas.md", ".agents/skills/s/SKILL.md"],
    );
    assert.deepStrictEqual(
      pacote.mensagens.map(({ text }) => text),
      ["Olá."],
    );
    assert.deepInclude(pacote.rotinas[0], { title: "Ver", enabled: true });
    yield* outra.copias.repor({ backupRef, requestId: "a1", replace: false });
    assert.isTrue((yield* outra.copias.estado).restartPending);
    // Every client is told, with where what was here will be.
    const ondeFica = NodePath.join(nova, "userdata", "joca-copias", "antes-da-reposicao");
    assert.deepStrictEqual(
      yield* outra.copias.mudancasDoReinicio.pipe(Stream.take(1), Stream.runCollect),
      [ondeFica],
    );
    assert.strictEqual(yield* arrancarDeNovo(nova), "reposta");
    assert.isFalse((yield* outra.copias.estado).restartPending);
    assert.isNull(yield* outra.copias.porReiniciar);

    assert.deepStrictEqual(yield* Effect.promise(() => doAssistentes(nova)), esperado);
    assert.deepStrictEqual(secretarias(nova), [
      ["bia", NodePath.join(nova, "assistentes", "bia")],
      ["joca", NodePath.join(nova, "joca")],
      ["rui", NodePath.join(nova, "assistentes", "rui")],
    ]);
    naoTem(yield* Effect.promise(() => tudoEm(nova)), ["segredo-de-uma-conta"]);

    // Over something that changed since: it asks, and keeps what was here.
    const instrucoes = NodePath.join(nova, "assistentes", "bia", "INSTRUCOES.md");
    yield* Effect.promise(() => escrever(instrucoes, "Mudado aqui."));
    const sobre = yield* outra.copias.abrir({ backupRef, requestId: "a2", phrase: frase });
    assert.isTrue(sobre.needsProof);
    yield* outra.copias.repor({
      backupRef,
      requestId: "a2",
      replace: true,
      proof: yield* outra.provar("restore", "a2"),
    });
    yield* arrancarDeNovo(nova);
    assert.deepStrictEqual(yield* Effect.promise(() => doAssistentes(nova)), esperado);
    assert.deepStrictEqual(
      yield* Effect.promise(() => guardadosDe(nova, "dados/assistentes/bia/INSTRUCOES.md")),
      ["Mudado aqui."],
    );
  }),
);

it.effect("goes in whole or not at all, and holds what would run by itself", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(Date.parse("2026-12-22T10:00:00.000Z"));
    const rede = fazerRede();
    const destino = pasta("disco");
    const velha = pasta("velha");
    const nova = pasta("nova");
    yield* Effect.promise(() => NodeFSP.mkdir(destino));
    yield* criarBase(velha, "velha");
    juntarAssistente(velha, "bia", "created", NodePath.join(velha, "assistentes", "bia"));
    juntarPedidos(velha, ["approved", "declined", "open", "used"]);
    // Two messages waiting to be sent, and a chat whose queue the person had held.
    juntarEmFila(velha, [
      ["r1", "fio-a", "{}"],
      ["r2", "fio-a", "{}"],
      ["r3", "fio-b", '{"queueHeld":true}'],
      ["r4", "fio-b", "{}"],
    ]);
    yield* Effect.promise(async () => {
      await escrever(NodePath.join(velha, "assistentes", "bia", "INSTRUCOES.md"), "Da cópia.");
      await escrever(NodePath.join(velha, "memoria", "global.md"), "Memória.");
      await escrever(NodePath.join(velha, "skills", "uma", "SKILL.md"), "skill");
    });
    const maquina = yield* rede.ligar("velha", velha);
    yield* encher(maquina);
    const frase = yield* criarFrase(maquina);
    yield* maquina.copias.configurar({
      destination: { environmentId: maquina.id, folderRef: destino },
    });
    yield* maquina.copias.fazer({ requestId: "r1" });

    yield* criarBase(nova, "nova");
    yield* Effect.promise(() =>
      escrever(NodePath.join(nova, "assistentes", "bia", "INSTRUCOES.md"), "Daqui."),
    );
    const outra = yield* rede.ligar("nova", nova);
    const lugar: JocaBackupPlace = { environmentId: outra.id, folderRef: destino };
    const backupRef = (yield* outra.copias.listar(lugar)).copies[0]!.ref;
    const antes = yield* Effect.promise(() => doAssistentes(nova));
    const reporNaOutra = Effect.fnUntraced(function* (requestId: string) {
      yield* outra.copias.abrir({ backupRef, requestId, phrase: frase });
      const proof = yield* outra.provar("restore", requestId);
      yield* outra.copias.repor({ backupRef, requestId, replace: true, proof });
    });

    // While it waits the vault takes nothing, which would be lost; given up, all is as it was.
    yield* reporNaOutra("a0");
    const pin = { kind: "pin", label: "Novo", sites: [], secret: "0000-pin" } as const;
    const recusas = yield* Effect.all([
      Effect.flip(outra.cofre.guardarItem(pin)),
      Effect.flip(outra.cofre.definirHost(null)),
      Effect.flip(outra.cofre.juntarCartao(CARTAO_DE_TESTE)),
    ]);
    assert.deepStrictEqual(
      recusas.map(({ reason }) => reason),
      ["unavailable", "unavailable", "unavailable"],
    );
    assert.match(recusas[0]!.message, /falta reiniciar a app/);
    const guardar = {
      op: "guardar",
      origin: "https://loja.test",
      username: "maria",
      password: "Hunter2-Teste",
    } as const;
    assert.isFalse((yield* outra.cofre.executar(guardar)).ok);
    // The app's own editor too, for the files that change places; any other file still saves.
    const gravar = (cwd: string, relativePath: string) =>
      recusaDoPedido(WS_METHODS.projectsWriteFile, { cwd, relativePath, contents: "x" }).pipe(
        Effect.provide(
          ServerConfig.layerTest(nova, nova).pipe(Layer.provide(NodeServices.layer), Layer.orDie),
        ),
      );
    assert.match(
      String(yield* gravar(NodePath.join(nova, "assistentes", "bia"), "INSTRUCOES.md")),
      /has to restart/,
    );
    assert.isNull(yield* gravar(NodePath.join(nova, "assistentes"), "../projeto/a.md"));
    assert.isNull(yield* gravar(pasta("projeto"), "INSTRUCOES.md"));
    // Asked again, the same request is done while it waits, and no longer once it was given up.
    const outraVez = { backupRef, requestId: "a0", replace: true } as const;
    assert.isTrue((yield* outra.copias.repor(outraVez)).restartNeeded);
    assert.isFalse((yield* outra.copias.desistir).restartPending);
    assert.include(yield* Effect.flip(outra.copias.repor(outraVez)), { code: "interrupted" });
    assert.isNull(yield* gravar(NodePath.join(nova, "assistentes", "bia"), "INSTRUCOES.md"));
    assert.strictEqual(yield* arrancarDeNovo(nova), "nada");
    assert.strictEqual(donoDaBase(nova), "nova");
    assert.strictEqual((yield* outra.cofre.guardarItem(pin)).items.length, 1);
    const [guardado] = (yield* outra.cofre.itens).items;
    yield* outra.cofre.apagarItem(guardado!.id);

    yield* reporNaOutra("a1");
    // The last folder to go in is taken by a file: by then the others already moved.
    yield* Effect.promise(async () => {
      await NodeFSP.rm(NodePath.join(nova, "skills"), { recursive: true, force: true });
      await escrever(NodePath.join(nova, "skills"), "estorva");
    });
    assert.strictEqual(yield* arrancarDeNovo(nova), "falhou");
    yield* Effect.promise(() => NodeFSP.rm(NodePath.join(nova, "skills")));
    assert.strictEqual(donoDaBase(nova), "nova");
    // Every file as it was; a folder left empty harms nothing.
    const depois = yield* Effect.promise(() => doAssistentes(nova));
    assert.deepStrictEqual(
      Object.fromEntries(Object.entries(depois).filter(([caminho]) => !caminho.endsWith("/"))),
      antes,
    );
    const reiniciada = yield* rede.ligar("nova", nova);
    assert.deepStrictEqual(yield* conteudo(reiniciada), { logins: 0, cards: 0, items: 0 });
    // Said once, wherever the person is in the app.
    yield* reiniciada.copias.arrancar;
    yield* reiniciada.copias.arrancar;
    assert.deepStrictEqual(
      reiniciada.avisos.map(({ title }) => title),
      ["A cópia de segurança não foi reposta"],
    );
    const falhou = yield* reiniciada.copias.estado;
    assert.isTrue(falhou.restoreFailed);
    assert.isFalse(falhou.restartPending);

    yield* reporNaOutra("a2");
    assert.strictEqual(yield* arrancarDeNovo(nova), "reposta");
    assert.strictEqual(donoDaBase(nova), "velha");
    assert.strictEqual(
      yield* Effect.promise(() =>
        NodeFSP.readFile(NodePath.join(nova, "assistentes", "bia", "INSTRUCOES.md"), "utf8"),
      ),
      "Da cópia.",
    );
    assert.deepStrictEqual(estadoDeEspera(nova), {
      parado: "restore",
      // A «sim» in the copy may have been spent since it was made.
      pedidos: ["approved:expired", "declined:declined", "open:expired", "used:used"],
      filas: ["r1:true", "r2:true", "r3:true", "r4:null"],
    });
    assert.deepStrictEqual(
      yield* Effect.promise(() =>
        NodeFSP.readFile(NodePath.join(nova, "userdata", "joca-copias", "em-espera.json"), "utf8"),
      ),
      '["fio-a"]',
    );
  }),
);

it.effect("keeps what it replaces under safe names, on Windows too", () =>
  Effect.gen(function* () {
    const casa = pasta("casa");
    const trabalho = NodePath.join(casa, "userdata", "joca-copias");
    const aRepor = NodePath.join(trabalho, "a-repor");
    const preparada = NodePath.join(aRepor, "assistentes");
    // Names a copy from another system, or a changed one, may carry.
    const caminhos = ["memoria/..\\..\\fora.txt", "memoria/Plano 2026:27?.md", "memoria/aux.md"];
    const pastas: PastasDaReposicao = {
      attachmentsDir: NodePath.join(casa, "userdata", "attachments"),
      baseDir: casa,
      stateDir: NodePath.join(casa, "userdata"),
      dbPath: dbDe(casa),
      pasta: trabalho,
      plataforma: "win32",
    };
    yield* Effect.promise(async () => {
      for (const [n, caminho] of caminhos.entries()) {
        await escrever(NodePath.join(preparada, "f", String(n)), "nova");
        await escrever(destinoDe(pastas, "dados", caminho), "antiga");
      }
      await escrever(
        NodePath.join(preparada, "indice.json"),
        JSON.stringify({
          versao: 1,
          origem: "/noutra",
          secretarias: [],
          ficheiros: caminhos.map((caminho, n) => ({ n, raiz: "dados", caminho })),
          vazias: [],
        }),
      );
      await escrever(
        NodePath.join(aRepor, "pronta.json"),
        '{"id":"teste","partes":["assistentes"]}',
      );
    });
    assert.strictEqual(yield* aplicarReposicao(pastas), "reposta");
    const guardados = NodePath.join(trabalho, "antes-da-reposicao", "assistentes-teste", "dados");
    const nomes = yield* Effect.promise(() => NodeFSP.readdir(NodePath.join(guardados, "memoria")));
    assert.deepStrictEqual(nomes.toSorted(), [
      "%61ux.md",
      "..%5c..%5cfora.txt",
      "Plano 2026%3a27%3f.md",
    ]);
  }),
);

it.effect("keeps the copies made last, whatever the clock said when they were made", () =>
  Effect.gen(function* () {
    const rede = fazerRede();
    const destino = pasta("disco");
    yield* Effect.promise(() => NodeFSP.mkdir(destino));
    yield* criarBase(pasta("casa"), "casa");
    const maquina = yield* rede.ligar("casa", pasta("casa"));
    yield* criarFrase(maquina);
    const lugar: JocaBackupPlace = { environmentId: maquina.id, folderRef: destino };
    yield* maquina.copias.configurar({ destination: lugar, keep: 2 });
    const datas = Effect.map(maquina.copias.listar(lugar), ({ copies }) =>
      copies.map(({ createdAt }) => createdAt.slice(0, 4)).toSorted(),
    );
    const feitaEm = Effect.fnUntraced(function* (ano: number, requestId: string) {
      yield* TestClock.setTime(Date.parse(`${ano}-06-01T10:00:00.000Z`));
      assert.strictEqual((yield* maquina.copias.fazer({ requestId })).run?.state, "done");
    });

    yield* feitaEm(2026, "r1");
    yield* feitaEm(2030, "r2");
    // The clock comes back: by date this one would be the oldest, and go at once.
    yield* feitaEm(2027, "r3");
    assert.deepStrictEqual(yield* datas, ["2027", "2030"]);
    yield* feitaEm(2020, "r4");
    assert.deepStrictEqual(yield* datas, ["2020", "2027"]);

    // A last copy dated in the future does not stop the daily one.
    yield* feitaEm(2030, "r5");
    yield* TestClock.setTime(Date.parse("2027-06-03T10:00:00.000Z"));
    yield* maquina.copias.varrer;
    assert.strictEqual((yield* maquina.copias.estado).lastSuccessAt, "2027-06-03T10:00:00.000Z");
  }),
);

it.effect("says the disk is full and leaves nothing behind", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(Date.parse("2026-12-22T10:00:00.000Z"));
    const rede = fazerRede();
    const destino = pasta("disco");
    yield* Effect.promise(() => NodeFSP.mkdir(destino));
    yield* criarBase(pasta("casa"), "casa");
    yield* Effect.acquireRelease(
      Effect.sync(() =>
        registarSeccao({
          id: "teste",
          versao: 1,
          soEmMemoria: false,
          medir: async () => ({ itens: 1, bytes: 1 }),
          exportar: async () => ({
            itens: 1,
            ficheiros: [
              {
                nome: "cheio",
                ler: async function* () {
                  yield Buffer.alloc(3 * 1024 * 1024);
                  throw Object.assign(new Error("no space left on device"), { code: "ENOSPC" });
                },
              },
            ],
          }),
          verificar: () => Promise.reject(new Error("not used")),
        }),
      ),
      (largar) => Effect.sync(largar),
    );
    const maquina = yield* rede.ligar("casa", pasta("casa"));
    yield* criarFrase(maquina);
    yield* maquina.copias.configurar({
      destination: { environmentId: maquina.id, folderRef: destino },
    });
    const { run } = yield* maquina.copias.fazer({ requestId: "r1" });
    assert.strictEqual(run?.errorCode, "space");
    assert.strictEqual(maquina.avisos.length, 1);
    assert.deepStrictEqual(yield* Effect.promise(() => NodeFSP.readdir(destino)), []);
    const trabalho = NodePath.join(pasta("casa"), "userdata", "joca-copias", "a-fazer");
    const sobrou = yield* Effect.promise(() =>
      NodeFSP.stat(trabalho).then(
        () => true,
        () => false,
      ),
    );
    assert.isFalse(sobrou);
  }),
);

it.effect("refuses a copy made by a newer version of the app, and says which", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(Date.parse("2026-12-22T10:00:00.000Z"));
    const rede = fazerRede();
    const destino = pasta("disco");
    yield* Effect.promise(() => NodeFSP.mkdir(destino));
    yield* criarBase(pasta("casa"), "casa");
    const maquina = yield* rede.ligar("casa", pasta("casa"));
    const frase = yield* criarFrase(maquina);
    const chaveDeCopia = yield* maquina.cofre.executar({ op: "chaveDeCopia" });
    assert.isTrue(chaveDeCopia.ok);
    const { chave, frase: embrulho } = (chaveDeCopia as { valor: unknown }).valor as {
      chave: string;
      frase: { kdf: typeof KDF_DA_FRASE; sal: string; chave: string };
    };
    const impressao = yield* maquina.cofre.impressao;
    yield* Effect.promise(() =>
      escreverCopia({
        destino: NodePath.join(destino, `joca-nova${EXTENSAO}`),
        cabecalho: {
          formato: "joca-copia",
          versao: 1,
          id: "nova",
          criadaEm: "2026-12-22T10:00:00.000Z",
          ambiente: maquina.id,
          maquina: impressao,
          comCofre: false,
          frase: embrulho,
        },
        chave: Buffer.from(chave, "base64url"),
        manifesto: { app: "99.0.0", maquina: "casa", seccoes: [] },
        seccoes: [],
      }),
    );
    const erro = yield* maquina.copias
      .abrir({
        backupRef: {
          environmentId: maquina.id,
          folderRef: destino,
          name: `joca-nova${EXTENSAO}`,
        },
        requestId: "a1",
        phrase: frase,
      })
      .pipe(Effect.flip);
    assert.strictEqual(erro.code, "newerVersion");
    assert.include(erro.message, "99.0.0");
  }),
);

it("never takes a file out of the folders the section writes", () => {
  const pastas: PastasDaReposicao = {
    attachmentsDir: pasta("casa/userdata/attachments"),
    baseDir: pasta("casa"),
    stateDir: pasta("casa/userdata"),
    dbPath: dbDe(pasta("casa")),
    pasta: pasta("casa/userdata/joca-copias"),
    plataforma: "linux",
  };
  for (const [raiz, caminho] of [
    ["dados", "assistentes/../userdata/settings.json"],
    ["dados", "userdata/secrets/chave.bin"],
    ["dados", "/etc/hosts"],
    ["estado", "settings.json"],
    ["estado", "joca-reg/../settings.json"],
  ] as const) {
    assert.throws(() => destinoDe(pastas, raiz, caminho), ErroDeCopia);
  }
  // Windows refuses these characters: the file still comes back, under an escaped name.
  assert.strictEqual(
    destinoDe({ ...pastas, plataforma: "win32" }, "dados", "joca/a:b?."),
    NodePath.join(pastas.baseDir, "joca", "a%3ab%3f%2e"),
  );
});

it.effect("news for a stopped chat survive the app closing and go once, on resume", () => {
  const ditos: Array<{ readonly title: string; readonly body: string }> = [];
  const threadId = ThreadId.make("fio-a");
  const enviados: Array<{ readonly id: string; readonly text: string }> = [];
  const pedidos: Array<string> = [];
  const threads = {
    getThreadShell: () => Effect.succeed({ projectId: "loja" }),
    sendToThread: (input: { messageId: string; text: string }) =>
      Effect.sync(() => void enviados.push({ id: input.messageId, text: input.text })),
    dispatch: ({ type }: { type: string }) => Effect.sync(() => void pedidos.push(type)),
  } as never as ThreadManagement.ThreadManagementService["Service"];
  return Effect.gen(function* () {
    const sql = Option.some(yield* SqlClient.SqlClient);
    const { ligar } = yield* pararTudoDeTeste("owner", [threadId]);
    const emMemoria = aoRetomar.size;
    yield* Effect.gen(function* () {
      const texto = "A pessoa disse que não. password=Hunter2-Teste";
      yield* dizerAoFio(sql, threads, { threadId, id: "aviso-1", texto });
      yield* guardarParaORetomar({ tipo: "fila", threadId }, Effect.void);
    }).pipe(Effect.scoped, Effect.provide(layerGuardados));
    // From here on, another start of the server.
    assert.strictEqual(aoRetomar.size, emMemoria);
    naoTem(yield* Effect.promise(() => tudoEm(raiz)), VALORES);
    yield* soltarFilasEsquecidas(sql);
    assert.deepStrictEqual(enviados, []);

    yield* ligar;
    yield* retomar;
    yield* retomar;
    assert.deepStrictEqual(
      enviados.map(({ id }) => id),
      ["aviso-1"],
    );
    assert.match(enviados[0]!.text, /^A pessoa disse que não/);
    assert.deepStrictEqual(pedidos, ["queue.resume"]);
    assert.lengthOf(ditos, 0);

    // A file cut half way holds nothing back: it is kept aside, and the person is told once.
    const { stateDir } = yield* ServerConfig.ServerConfig;
    const pastaDasCopias = NodePath.join(stateDir, "joca-copias");
    yield* Effect.promise(() => escrever(NodePath.join(pastaDasCopias, "ao-retomar.json"), "[{"));
    yield* Effect.suspend(() => guardarParaORetomar({ tipo: "fila", threadId }, Effect.void)).pipe(
      Effect.provide(layerGuardados),
    );
    yield* retomar;
    yield* retomar;
    assert.deepStrictEqual(pedidos, ["queue.resume", "queue.resume"]);
    assert.lengthOf(ditos, 1);
    assert.strictEqual(ditos[0]!.title, "Some messages could not be delivered");
    const postos = yield* Effect.promise(() => NodeFSP.readdir(pastaDasCopias));
    assert.lengthOf(postos, 1);
    assert.strictEqual(
      yield* Effect.promise(() =>
        NodeFSP.readFile(NodePath.join(pastaDasCopias, postos[0]!), "utf8"),
      ),
      "[{",
    );
  }).pipe(
    Effect.scoped,
    Effect.provideService(ThreadManagement.ThreadManagementService, threads),
    Effect.provideService(JocaAvisos.JocaAvisos, {
      criar: (aviso: { title: string; body: string }) => Effect.sync(() => void ditos.push(aviso)),
    } as never),
    Effect.provide(
      Layer.mergeAll(
        SqlitePersistence.layerMemory,
        ServerSettings.layerTest({
          jocaPerson: {
            language: { value: '"en"', revision: 1, updatedAt: "2026-12-01T00:00:00.000Z" },
          },
        }),
      ).pipe(
        Layer.provideMerge(Layer.suspend(() => ServerConfig.layerTest(process.cwd(), raiz))),
        Layer.provideMerge(NodeServices.layer),
        Layer.provideMerge(NodeCrypto.layer),
      ),
    ),
  );
});

it.effect("tells about a backup that failed in the person's language", () =>
  Effect.gen(function* () {
    const rede = fazerRede();
    const avisoEm = Effect.fnUntraced(function* (language: "pt" | "en") {
      yield* criarBase(pasta(language), language);
      const maquina = yield* rede.ligar(language, pasta(language), language);
      yield* maquina.copias.fazer({ requestId: "r1" });
      const { body, title } = maquina.avisos[0]!;
      return { body, title };
    });
    assert.deepStrictEqual(yield* avisoEm("en"), {
      title: "The backup wasn’t made",
      body: "Something went wrong half way. The last good backup is still kept. See Settings, Vault.",
    });
    assert.deepStrictEqual(yield* avisoEm("pt"), {
      title: "A cópia de segurança não foi feita",
      body: "Algo correu mal a meio. A última cópia boa continua guardada. Vê em Definições, Cofre.",
    });
  }),
);
