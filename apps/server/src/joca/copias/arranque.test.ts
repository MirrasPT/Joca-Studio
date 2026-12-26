// oxlint-disable effecttsgo/node-builtin-import -- Real files, with the disk made to fail at each change.
import * as NodeFSP from "node:fs/promises";
import * as NodeModule from "node:module";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

import { afterEach, assert, beforeEach, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Logger from "effect/Logger";

import {
  aplicarReposicao,
  desistirDaReposicao,
  lerFalha,
  type PastasDaReposicao,
  prepararReposicao,
} from "./arranque.ts";
import { faltaReiniciar, reposicaoPorAplicar } from "./pendente.ts";

let raiz: string;
beforeEach(async () => {
  raiz = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "joca-arranque-"));
});
afterEach(() => NodeFSP.rm(raiz, { recursive: true, force: true }));

const MUDANCAS = ["cp", "mkdir", "rename", "rm", "writeFile"] as const;
const verdadeiras = { ...NodeFSP };
// The namespace is read-only; what `require` gives is not, and `syncBuiltinESMExports` copies it over.
const modulo: typeof NodeFSP = NodeModule.createRequire(import.meta.url)("node:fs/promises");

/** Runs with the change number `n` refused, and with `cai` every one after it too: the app is gone. */
const comDisco = async <A>(modo: "cai" | "falha", n: number, correr: () => Promise<A>) => {
  let feitas = 0;
  for (const nome of MUDANCAS) {
    Object.assign(modulo, {
      [nome]: async (...args: ReadonlyArray<never>) => {
        feitas += 1;
        if (feitas === n || (modo === "cai" && feitas > n)) {
          throw Object.assign(new Error("the disk stopped"), { code: "EIO" });
        }
        return Reflect.apply(verdadeiras[nome], modulo, args);
      },
    });
  }
  NodeModule.syncBuiltinESMExports();
  try {
    await correr().catch(() => {});
    return feitas >= n;
  } finally {
    for (const nome of MUDANCAS) Object.assign(modulo, { [nome]: verdadeiras[nome] });
    NodeModule.syncBuiltinESMExports();
  }
};

const escrever = async (caminho: string, texto: string) => {
  await NodeFSP.mkdir(NodePath.dirname(caminho), { recursive: true });
  await NodeFSP.writeFile(caminho, texto);
};

const criarBase = async (ficheiro: string, dono: string) => {
  await NodeFSP.mkdir(NodePath.dirname(ficheiro), { recursive: true });
  const db = new NodeSqlite.DatabaseSync(ficheiro);
  db.exec(`CREATE TABLE teste (dono TEXT); INSERT INTO teste VALUES ('${dono}')`);
  db.close();
};

const DA_COPIA = [
  { n: 0, raiz: "dados", caminho: "assistentes/bia/INSTRUCOES.md" },
  { n: 1, raiz: "dados", caminho: "assistentes/bia/nova.md" },
  { n: 2, raiz: "dados", caminho: "memoria/igual.md" },
  { n: 3, raiz: "estado", caminho: "joca-reg/regras.json" },
];

const pastasDe = (casa: string): PastasDaReposicao => ({
  baseDir: casa,
  stateDir: NodePath.join(casa, "userdata"),
  dbPath: NodePath.join(casa, "userdata", "statev2.sqlite"),
  attachmentsDir: NodePath.join(casa, "userdata", "attachments"),
  pasta: NodePath.join(casa, "userdata", "joca-copias"),
  plataforma: "linux",
});

/** A machine with something of its own in all three parts, and what a backup of another one brings. */
const maquina = async (nome: string) => {
  const casa = NodePath.join(raiz, nome);
  const pastas = pastasDe(casa);
  const cofre = NodePath.join(pastas.stateDir, "joca-cofre");
  await criarBase(pastas.dbPath, "daqui");
  await escrever(NodePath.join(cofre, "cofre.bin"), "daqui");
  await escrever(NodePath.join(cofre, "maquina.json"), "daqui");
  await escrever(NodePath.join(casa, "assistentes", "bia", "INSTRUCOES.md"), "daqui");
  await escrever(NodePath.join(casa, "memoria", "igual.md"), "igual");
  await escrever(NodePath.join(pastas.stateDir, "joca-reg", "regras.json"), "daqui");
  await escrever(NodePath.join(pastas.stateDir, "joca-reg", "pedidos.json"), "daqui");
  // What «Parar tudo» kept for the chats of here: another machine's never get it.
  await escrever(NodePath.join(pastas.pasta, "ao-retomar.json"), "daqui");
  const copia = NodePath.join(casa, "aberta");
  await criarBase(NodePath.join(copia, "conversas", "conversas.sqlite"), "copia");
  await escrever(NodePath.join(copia, "conversas", "anexos", "foto.png"), "copia");
  await escrever(NodePath.join(copia, "cofre", "cofre.bin"), "copia");
  await escrever(NodePath.join(copia, "cofre", "maquina.json"), "copia");
  for (const { n } of DA_COPIA) {
    await escrever(NodePath.join(copia, "assistentes", "f", `${n}`), n === 2 ? "igual" : "copia");
  }
  await escrever(
    NodePath.join(copia, "assistentes", "indice.json"),
    JSON.stringify({
      versao: 1,
      origem: "/noutra",
      secretarias: [],
      ficheiros: DA_COPIA,
      vazias: ["skills"],
    }),
  );
  return pastas;
};

const preparar = (pastas: PastasDaReposicao, id = "r1") =>
  prepararReposicao(
    pastas,
    ["cofre", "conversas", "assistentes"].map((parte) => ({
      id: parte,
      preparada: {
        substitui: true,
        preparar: (destino) =>
          NodeFSP.rename(NodePath.join(pastas.baseDir, "aberta", parte), destino),
      },
    })),
    { agora: "2026-12-24T10:00:00.000Z", id },
  );

const arrancar = (pastas: PastasDaReposicao) =>
  // oxlint-disable-next-line t3code/no-manual-effect-runtime-in-tests -- each start is cut from plain promises, with the disk replaced around it
  Effect.runPromiseExit(aplicarReposicao(pastas).pipe(Effect.provide(Logger.layer([])))).then(
    (fim) => (Exit.isSuccess(fim) ? fim.value : "morreu"),
  );

const ler = (caminho: string) => NodeFSP.readFile(caminho, "utf8").catch(() => null);

/** Whose each part is: one word when all came from the same place. */
const deQuem = async ({ baseDir, dbPath, pasta, stateDir }: PastasDaReposicao) => {
  const db = new NodeSqlite.DatabaseSync(dbPath, { readOnly: true });
  const dono = db.prepare("SELECT dono FROM teste").get()?.dono;
  db.close();
  const nova = await ler(NodePath.join(baseDir, "assistentes", "bia", "nova.md"));
  const partes = [
    dono,
    await ler(NodePath.join(stateDir, "joca-cofre", "cofre.bin")),
    await ler(NodePath.join(stateDir, "joca-cofre", "maquina.json")),
    await ler(NodePath.join(baseDir, "assistentes", "bia", "INSTRUCOES.md")),
    nova ?? "daqui",
    await ler(NodePath.join(stateDir, "joca-reg", "regras.json")),
    (await ler(NodePath.join(pasta, "ao-retomar.json"))) ?? "copia",
  ];
  assert.strictEqual(await ler(NodePath.join(baseDir, "memoria", "igual.md")), "igual");
  return partes.every((parte) => parte === dono) ? String(dono) : `mistura: ${partes.join(", ")}`;
};

/** What the copy took the place of is still on the disk. */
const nadaSePerdeu = async (pastas: PastasDaReposicao, onde: string) => {
  if ((await deQuem(pastas)) === "daqui") return;
  // Every yes given before it is gone.
  const pedidos = NodePath.join(pastas.stateDir, "joca-reg", "pedidos.json");
  assert.isNull(await ler(pedidos), onde);
  const guardada = NodePath.join(pastas.pasta, "antes-da-reposicao");
  const guardados = [
    NodePath.join(pastas.stateDir, "joca-cofre", "cofre.bin.antes-da-reposicao-r1"),
    NodePath.join(guardada, "assistentes-r1", "dados", "assistentes", "bia", "INSTRUCOES.md"),
    NodePath.join(guardada, "assistentes-r1", "estado", "joca-reg", "regras.json"),
  ];
  for (const ficheiro of guardados) assert.strictEqual(await ler(ficheiro), "daqui", onde);
  const db = new NodeSqlite.DatabaseSync(NodePath.join(guardada, "conversas-r1.sqlite"), {
    readOnly: true,
  });
  assert.strictEqual(db.prepare("SELECT dono FROM teste").get()?.dono, "daqui", onde);
  db.close();
  assert.isNotNull(await ler(NodePath.join(pastas.pasta, "mudar-caminhos.json")), onde);
  assert.isNotNull(await ler(NodePath.join(pastas.pasta, "em-espera.json")), onde);
  assert.strictEqual(await ler(NodePath.join(pastas.attachmentsDir, "foto.png")), "copia", onde);
};

const emCadaMudanca = async (
  fazer: (pastas: PastasDaReposicao) => Promise<unknown>,
  verificar: (pastas: PastasDaReposicao, modo: "cai" | "falha", onde: string) => Promise<void>,
  antes: (pastas: PastasDaReposicao) => Promise<unknown> = async () => {},
) => {
  let cortes = 0;
  for (const modo of ["cai", "falha"] as const) {
    for (let n = 1; ; n += 1) {
      const pastas = await maquina(`${modo}-${n}`);
      await antes(pastas);
      if (!(await comDisco(modo, n, () => fazer(pastas)))) break;
      await verificar(pastas, modo, `${modo} ${n}`);
      cortes += 1;
      await NodeFSP.rm(pastas.baseDir, { recursive: true });
    }
  }
  assert.isAbove(cortes, 15);
};

// oxlint-disable-next-line t3code/no-test-timeout-or-unreasoned-skip -- hundreds of restores on a real disk
it("restores all three parts or none, wherever the preparation is cut", { timeout: 270_000 }, () =>
  emCadaMudanca(preparar, async (pastas, _modo, onde) => {
    // The app goes on with what it had, whatever is waiting.
    assert.strictEqual(await deQuem(pastas), "daqui", onde);
    const pronta = reposicaoPorAplicar(pastas.pasta);
    assert.strictEqual(await arrancar(pastas), pronta ? "reposta" : "nada", onde);
    assert.strictEqual(await deQuem(pastas), pronta ? "copia" : "daqui", onde);
    assert.isFalse(reposicaoPorAplicar(pastas.pasta), onde);
    await nadaSePerdeu(pastas, onde);
  }),
);

// oxlint-disable-next-line t3code/no-test-timeout-or-unreasoned-skip -- hundreds of restores on a real disk
it(
  "restores all three parts or none, wherever the start is cut or the disk fails",
  { timeout: 270_000 },
  () =>
    emCadaMudanca(
      arrancar,
      async (pastas, modo, onde) => {
        if (modo === "cai") {
          // Cut again further on, and then left alone.
          await comDisco("cai", 3, () => arrancar(pastas));
          await arrancar(pastas);
          assert.strictEqual(await deQuem(pastas), "copia", onde);
        } else {
          // The app opens right after this start.
          assert.notInclude(await deQuem(pastas), "mistura", onde);
          assert.strictEqual(
            (await lerFalha(pastas.pasta)) !== null,
            (await deQuem(pastas)) === "daqui",
            onde,
          );
          assert.isFalse(reposicaoPorAplicar(pastas.pasta), onde);
          await arrancar(pastas);
        }
        assert.isFalse(reposicaoPorAplicar(pastas.pasta), onde);
        await nadaSePerdeu(pastas, onde);
        const fim = await deQuem(pastas);
        assert.strictEqual(await arrancar(pastas), "nada", onde);
        assert.strictEqual(await deQuem(pastas), fim, onde);
      },
      preparar,
    ),
);

it("gives up a restore it cannot read, and never keeps the app waiting for it", async () => {
  const estragos = {
    "sem-lista": (a) => NodeFSP.rm(NodePath.join(a, "assistentes", "indice.json")),
    "lista-vazia": (a) => NodeFSP.writeFile(NodePath.join(a, "assistentes", "indice.json"), ""),
    "marca-vazia": (a) => NodeFSP.writeFile(NodePath.join(a, "pronta.json"), ""),
    "sem-base": (a) => NodeFSP.rm(NodePath.join(a, "conversas", "conversas.sqlite")),
    "base-estragada": (a) =>
      NodeFSP.writeFile(NodePath.join(a, "conversas", "conversas.sqlite"), "lixo"),
    // Opens as a database with nothing in it, which would empty the app without a word.
    "base-vazia": (a) => NodeFSP.writeFile(NodePath.join(a, "conversas", "conversas.sqlite"), ""),
    "sem-um-ficheiro": (a) => NodeFSP.rm(NodePath.join(a, "assistentes", "f", "1")),
    // One that is here too: the one here is never taken for the one that came.
    "sem-um-que-ca-ha": (a) => NodeFSP.rm(NodePath.join(a, "assistentes", "f", "0")),
    "sem-cofre": (a) => NodeFSP.rm(NodePath.join(a, "cofre"), { recursive: true }),
  } satisfies Record<string, (aRepor: string) => Promise<void>>;
  for (const [nome, estragar] of Object.entries(estragos)) {
    const pastas = await maquina(nome);
    await preparar(pastas);
    await estragar(NodePath.join(pastas.pasta, "a-repor"));
    assert.strictEqual(await arrancar(pastas), "falhou", nome);
    assert.isFalse(reposicaoPorAplicar(pastas.pasta), nome);
    assert.strictEqual(await deQuem(pastas), "daqui", nome);
    assert.deepStrictEqual(await lerFalha(pastas.pasta), { guardadoEm: null, avisada: false });
    assert.strictEqual(await arrancar(pastas), "nada", nome);
  }
});

it("asks for no restart when another program holds the mark of a restore that is in", async () => {
  const pastas = await maquina("presa");
  await preparar(pastas);
  const aRepor = NodePath.join(pastas.pasta, "a-repor");
  // As Windows does it: neither the open file nor the folder around it can be moved or removed.
  const presos = [aRepor, NodePath.join(aRepor, "pronta.json")];
  for (const nome of ["rename", "rm"] as const) {
    Object.assign(modulo, {
      [nome]: async (...args: ReadonlyArray<never>) => {
        if (presos.includes(String(args[0]))) {
          throw Object.assign(new Error("another program has it"), { code: "EBUSY" });
        }
        return Reflect.apply(verdadeiras[nome], modulo, args);
      },
    });
  }
  NodeModule.syncBuiltinESMExports();
  try {
    assert.strictEqual(await arrancar(pastas), "reposta");
  } finally {
    Object.assign(modulo, { rename: verdadeiras.rename, rm: verdadeiras.rm });
    NodeModule.syncBuiltinESMExports();
  }
  assert.isFalse(faltaReiniciar(pastas.stateDir));
  await nadaSePerdeu(pastas, "presa");
  // The next start, with the file free, takes what was left.
  assert.strictEqual(await arrancar(pastas), "reposta");
  assert.strictEqual(await deQuem(pastas), "copia");
  assert.isFalse(reposicaoPorAplicar(pastas.pasta));
});

it("says that it failed on a disk with no room until the restore is out", async () => {
  const pastas = await maquina("cheio");
  await preparar(pastas);
  const aRepor = NodePath.join(pastas.pasta, "a-repor");
  await NodeFSP.rm(NodePath.join(aRepor, "cofre"), { recursive: true });
  Object.assign(modulo, {
    writeFile: async (...args: Parameters<typeof NodeFSP.writeFile>) => {
      if (reposicaoPorAplicar(pastas.pasta) || (await ler(NodePath.join(aRepor, "lista"))) !== null)
        throw Object.assign(new Error("no space left"), { code: "ENOSPC" });
      return verdadeiras.writeFile(...args);
    },
  });
  await verdadeiras.writeFile(NodePath.join(aRepor, "lista"), "");
  NodeModule.syncBuiltinESMExports();
  try {
    assert.strictEqual(await arrancar(pastas), "falhou");
  } finally {
    Object.assign(modulo, { writeFile: verdadeiras.writeFile });
    NodeModule.syncBuiltinESMExports();
  }
  assert.strictEqual(await deQuem(pastas), "daqui");
  assert.deepStrictEqual(await lerFalha(pastas.pasta), { guardadoEm: null, avisada: false });
});

it("says that a restore of the version before had already changed the vault", async () => {
  for (const comConversas of [true, false]) {
    const pastas = await maquina(`de-antes-${comConversas}`);
    await escrever(NodePath.join(pastas.pasta, "desfazer-no-arranque.json"), "{}");
    await escrever(NodePath.join(pastas.pasta, "a-repor-assistentes", "pronta.json"), "{}");
    if (comConversas) await escrever(NodePath.join(pastas.pasta, "a-repor", "pronta.json"), "{}");
    assert.strictEqual(await arrancar(pastas), "falhou");
    assert.deepStrictEqual(await lerFalha(pastas.pasta), {
      guardadoEm: null,
      cofreEm: NodePath.join(pastas.stateDir, "joca-cofre"),
      avisada: false,
    });
    assert.strictEqual(await arrancar(pastas), "nada");
  }
});

it("drops a restore the person gives up, and puts in the last one of two", async () => {
  const pastas = await maquina("desiste");
  await preparar(pastas);
  await desistirDaReposicao(pastas.pasta);
  assert.isFalse(reposicaoPorAplicar(pastas.pasta));
  assert.strictEqual(await arrancar(pastas), "nada");
  assert.strictEqual(await deQuem(pastas), "daqui");
  assert.isNull(await lerFalha(pastas.pasta));

  const duas = await maquina("duas");
  await NodeFSP.cp(NodePath.join(duas.baseDir, "aberta"), NodePath.join(duas.baseDir, "outra"), {
    recursive: true,
  });
  await preparar(duas, "r0");
  await NodeFSP.rm(NodePath.join(duas.baseDir, "aberta"), { recursive: true, force: true });
  await NodeFSP.rename(NodePath.join(duas.baseDir, "outra"), NodePath.join(duas.baseDir, "aberta"));
  await preparar(duas);
  assert.strictEqual(await arrancar(duas), "reposta");
  assert.strictEqual(await deQuem(duas), "copia");
  await nadaSePerdeu(duas, "duas");
});
