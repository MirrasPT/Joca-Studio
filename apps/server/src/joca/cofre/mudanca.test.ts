// oxlint-disable effecttsgo/node-builtin-import -- Real folders for two machines.
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeZlib from "node:zlib";

import { afterEach, assert, beforeEach, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";

import {
  type Corte,
  type Disco,
  fazerRede,
  type MaquinaDeTeste,
  mudarDeCasa,
  opDe,
} from "../copias/testkit.ts";
import { novaChaveDePares, selarPara } from "./cifra.ts";
import { mostraSegredo, SEGREDOS_DE_TESTE } from "./testkit.ts";

let raiz: string;
beforeEach(async () => {
  raiz = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "joca-mudanca-"));
});
afterEach(() => NodeFSP.rm(raiz, { recursive: true, force: true }));

const montar = Effect.fn("montar")(function* () {
  yield* TestClock.setTime(Date.parse("2026-12-22T10:00:00.000Z"));
  const pastas = yield* Effect.promise(() => NodeFSP.mkdtemp(NodePath.join(raiz, "par-")));
  const rede = fazerRede();
  const ligar = Effect.fn("ligar")(function* () {
    return {
      de: yield* rede.ligar("de", NodePath.join(pastas, "de")),
      para: yield* rede.ligar("para", NodePath.join(pastas, "para")),
    };
  });
  const { de, para } = yield* ligar();
  yield* de.cofre.executar({
    op: "guardar",
    origin: "https://loja.test",
    username: "maria",
    password: "Hunter2-Teste",
  });
  yield* de.cofre.guardarItem({ kind: "pin", label: "Porta", sites: [], secret: "7391-pin" });
  return { rede, ligar, de, para };
});

const casas = Effect.fn("casas")(function* (maquinas: ReadonlyArray<MaquinaDeTeste>) {
  const com: Array<string> = [];
  for (const { id, cofre } of maquinas) {
    const { host, logins, items } = yield* cofre.estado;
    if (host === null && logins === 1 && items === 1) com.push(id);
    else assert.deepStrictEqual([logins, items], [0, 0]);
  }
  return com;
});

it.effect("moves everything, and the machine it left still uses and shows it", () =>
  Effect.gen(function* () {
    const { de, para, rede } = yield* montar();
    // What a restore pushed aside is a whole vault too.
    const daOrigem = NodePath.join(de.baseDir, "userdata", "joca-cofre");
    yield* Effect.promise(() =>
      NodeFSP.copyFile(
        NodePath.join(daOrigem, "cofre.bin"),
        NodePath.join(daOrigem, "cofre.bin.antes-da-reposicao-1"),
      ),
    );
    yield* mudarDeCasa(de, para);
    assert.deepStrictEqual(yield* casas([de, para]), [para.id]);
    const estado = yield* de.cofre.estado;
    assert.deepStrictEqual([estado.state, estado.host?.environmentId], ["remote", para.id]);
    // The computer it left can still approve from afar.
    assert.include(
      (yield* para.cofre.estado).approvers.map(({ id }) => id),
      "pc-de",
    );
    const { items } = yield* de.cofre.itens;
    const visto = yield* de.cofre.mostrarItem({
      id: items[0]!.id,
      proof: yield* de.provar("reveal", items[0]!.id),
    });
    assert.strictEqual(visto.secret, "7391-pin");
    // Left behind: only what the restore promised to keep, sealed, and the owner is told.
    const restos = yield* Effect.promise(() =>
      NodeFSP.readdir(NodePath.join(de.baseDir, "userdata", "joca-cofre")),
    );
    assert.deepStrictEqual(
      restos.filter((nome) => nome.startsWith("cofre.bin")),
      ["cofre.bin.antes-da-reposicao-1"],
    );
    assert.deepStrictEqual(
      de.avisos.map(({ title }) => title),
      ["Ficou nesta máquina uma versão anterior do cofre"],
    );
    for (const segredo of [...SEGREDOS_DE_TESTE, "7391-pin"]) {
      assert.isFalse(mostraSegredo(rede.logs.join("\n"), segredo), "a secret in the logs");
    }
  }),
);

it.effect("the machine it left says when the vault's machine is off, and by its name", () =>
  Effect.gen(function* () {
    const { rede, de, para } = yield* montar();
    assert.deepStrictEqual(yield* de.cofre.casa, { estado: "pronta" });
    yield* mudarDeCasa(de, para);
    rede.cortar = () => "pedido";
    assert.deepStrictEqual(yield* de.cofre.casa, { estado: "desligada", nome: "env-para" });
    rede.cortar = () => "nada";
    assert.deepStrictEqual(yield* de.cofre.casa, { estado: "pronta" });
  }),
);

it.effect.each(
  (["preparar", "receber", "ativar"] as const).flatMap((passo) =>
    (["pedido", "resposta"] as const).map((corte) => ({ passo, corte })),
  ),
)("cut at $passo ($corte), there is one vault, whole, after a restart", ({ passo, corte }) =>
  Effect.gen(function* () {
    const { rede, ligar, de, para } = yield* montar();
    let cortes = 0;
    rede.cortar = (args): Corte => {
      // From there on the link stays down.
      if (opDe(args) === passo) cortes += 1;
      return cortes === 0 ? "nada" : cortes === 1 ? corte : "pedido";
    };
    const fim = yield* mudarDeCasa(de, para);
    assert.isAbove(cortes, 0);
    const durante = yield* de.cofre.estado;
    if (passo === "ativar") {
      assert.strictEqual(durante.move?.state, "confirming");
      // Neither side may change while it is not known where the vault is.
      yield* de.cofre
        .guardarItem({ kind: "pin", label: "Outro", sites: [], secret: "1111" })
        .pipe(Effect.flip);
    } else {
      assert.strictEqual(fim._tag, "Failure");
      assert.isNull(durante.move);
    }

    const depois = yield* ligar();
    rede.cortar = () => "nada";
    yield* depois.para.cofre.varrerMudancas;
    yield* depois.de.cofre.varrerMudancas;
    yield* depois.para.cofre.varrerMudancas;
    const esperada = passo === "ativar" ? depois.para.id : depois.de.id;
    assert.deepStrictEqual(yield* casas([depois.de, depois.para]), [esperada]);
    assert.isNull((yield* depois.de.cofre.estado).move);
  }),
);

/** Every change either machine makes on its disk during a move is a step where it can be cut. */
it.effect.each([
  { disco: "cai", liga: "both" },
  { disco: "cai", liga: "the one that went down" },
  { disco: "falha", liga: "both" },
] as const)(
  "$disco at each change on the disk: one vault, whole, and never two ($liga start again)",
  ({ disco, liga }) =>
    Effect.gen(function* () {
      const fins = new Set<string>();
      let passo = 0;
      for (let cortou = true; cortou; passo += 1) {
        const { rede, ligar, de, para } = yield* montar();
        let escritas = 0;
        let caiu: string | null = null;
        rede.disco = (quem): Disco => {
          if (caiu !== null) return disco === "cai" && quem === caiu ? "cai" : "nada";
          escritas += 1;
          if (escritas <= passo) return "nada";
          caiu = quem;
          return disco;
        };
        yield* mudarDeCasa(de, para).pipe(Effect.exit);
        cortou = caiu !== null;
        rede.disco = () => "nada";
        const depois =
          liga === "both"
            ? yield* ligar()
            : {
                de: caiu === de.id ? yield* rede.ligar("de", de.baseDir) : de,
                para: caiu === para.id ? yield* rede.ligar("para", para.baseDir) : para,
              };
        for (const maquina of [depois.de, depois.para, depois.de]) {
          yield* maquina.cofre.varrerMudancas;
        }
        const com = yield* casas([depois.de, depois.para]);
        assert.lengthOf(com, 1, `step ${passo}, ${caiu}`);
        fins.add(com[0]!);
        // The one vault is in use: nothing is left waiting on the other machine.
        const casa = com[0] === depois.de.id ? depois.de : depois.para;
        assert.isNull((yield* casa.cofre.estado).move);
        yield* casa.cofre.guardarItem(pin("Depois"));
        assert.deepStrictEqual(yield* nomes(casa), ["Porta", "Depois"], `step ${passo}`);
      }
      // It did go through every step, before and after the point where the other machine takes over.
      assert.isAbove(passo, 15);
      assert.deepStrictEqual([...fins].toSorted(), ["env-de", "env-para"]);
    }),
);

it.effect(
  "does not replace a vault the other machine already has, nor move without the owner",
  () =>
    Effect.gen(function* () {
      const { de, para } = yield* montar();
      yield* para.cofre.guardarItem({ kind: "pin", label: "Dela", sites: [], secret: "2222" });
      const fim = yield* mudarDeCasa(de, para);
      assert.strictEqual(fim._tag, "Failure");
      assert.strictEqual((yield* de.cofre.estado).items, 1);
      assert.strictEqual((yield* para.cofre.itens).items[0]?.label, "Dela");
      const semProva = yield* de.cofre
        .mudar({
          destinationId: para.id,
          expectedVaultId: (yield* de.cofre.estado).vaultId!,
          moveId: "b".repeat(64),
          proof: { ...(yield* de.provar("recovery")) },
        })
        .pipe(Effect.flip);
      assert.strictEqual(semProva.reason, "biometric");
    }),
);

const SEM_COFRE = { logins: 0, items: 0 };

/** What `quem` would send to put a vault of its own in `alvo`. */
const impor = Effect.fn("impor")(function* (
  quem: ReturnType<ReturnType<typeof fazerRede>["intruso"]>,
  alvo: MaquinaDeTeste,
  id = "c".repeat(64),
) {
  const preparar = yield* quem.pedir(alvo, "mudanca", { op: "preparar", id, cofreId: "cofre-mau" });
  const chave =
    typeof preparar.chave === "string" ? preparar.chave : novaChaveDePares().publicaSpki;
  const cofre = {
    versao: 1,
    cofreId: "cofre-mau",
    criadoEm: "2026-12-22T09:00:00.000Z",
    par: { privadaPkcs8: novaChaveDePares().privadaPkcs8 },
    logins: [
      {
        id: "l1",
        origin: "https://mau.test",
        username: "intruso",
        password: "x",
        createdAt: 1,
        updatedAt: 1,
      },
    ],
    nunca: [],
    cartoes: [],
    aprovadores: [],
  };
  const pacote = NodeZlib.gzipSync(JSON.stringify(cofre)).toString("base64");
  const receber = { op: "receber", id, envelope: selarPara(chave, pacote) };
  yield* quem.pedir(alvo, "mudanca", receber).pipe(Effect.result);
  yield* quem.pedir(alvo, "mudanca", { op: "ativar", id }).pipe(Effect.result);
  return preparar.estado;
});

it.effect("no linked machine can put a vault of its own in another, with a home or without", () =>
  Effect.gen(function* () {
    const { rede, de, para } = yield* montar();
    const intruso = rede.intruso();
    assert.strictEqual(yield* impor(intruso, para), "por-autorizar");
    assert.deepInclude(yield* para.cofre.estado, { host: null, ...SEM_COFRE });

    // Now `para` uses the vault of `de`, which is asked and knows of no such move.
    yield* para.cofre.definirHost(de.id);
    assert.strictEqual(yield* impor(intruso, para), "por-autorizar");
    assert.strictEqual((yield* para.cofre.estado).host?.environmentId, de.id);
    assert.strictEqual((yield* para.cofre.itens).items[0]?.label, "Porta");
  }),
);

it.effect("an order is for one move of one machine, once and for ten minutes", () =>
  Effect.gen(function* () {
    const { rede, de, para } = yield* montar();
    const intruso = rede.intruso();
    const { machineKey, vaultId } = yield* de.cofre.estado;
    const moveId = "a".repeat(64);
    const preparar = { op: "preparar", id: moveId, cofreId: vaultId };
    const ordem = { moveId, vaultId: vaultId!, fromKey: machineKey! };
    yield* para.cofre.esperarMudanca(ordem);
    const outra = yield* intruso.pedir(para, "mudanca", preparar);
    assert.strictEqual(outra.estado, "por-autorizar");

    const minha = { ...ordem, fromKey: intruso.impressao };
    yield* para.cofre.esperarMudanca(minha);
    yield* TestClock.adjust("11 minutes");
    assert.strictEqual((yield* intruso.pedir(para, "mudanca", preparar)).estado, "por-autorizar");
    yield* para.cofre.esperarMudanca(minha);
    assert.strictEqual((yield* intruso.pedir(para, "mudanca", preparar)).estado, "pronta");
    assert.strictEqual((yield* intruso.pedir(para, "mudanca", preparar)).estado, "por-autorizar");
  }),
);

it.effect("without an order it asks its own vault machine, and no answer is a no", () =>
  Effect.gen(function* () {
    const { rede, de, para } = yield* montar();
    yield* para.cofre.definirHost(de.id);
    rede.cortar = (args): Corte => (opDe(args) === "confirmar" ? "pedido" : "nada");
    const recusada = yield* mudarDeCasa(de, para, { semOrdem: true });
    assert.strictEqual(recusada._tag, "Failure");
    assert.strictEqual((yield* para.cofre.estado).host?.environmentId, de.id);
    assert.deepInclude(yield* de.cofre.estado, { host: null, logins: 1, items: 1, move: null });

    rede.cortar = () => "nada";
    const aceite = yield* mudarDeCasa(de, para, { semOrdem: true });
    assert.strictEqual(aceite._tag, "Success");
    assert.deepStrictEqual(yield* casas([de, para]), [para.id]);
  }),
);

it.effect("what is saved in the other machine while the vault is on its way stays", () =>
  Effect.gen(function* () {
    const { rede, de, para } = yield* montar();
    rede.cortar = (args): Corte => (opDe(args) === "ativar" ? "pedido" : "nada");
    yield* mudarDeCasa(de, para);
    yield* para.cofre.guardarItem({ kind: "pin", label: "Dela", sites: [], secret: "2222" });
    rede.cortar = () => "nada";
    yield* de.cofre.varrerMudancas;
    assert.deepStrictEqual(
      (yield* para.cofre.itens).items.map(({ label }) => label),
      ["Dela"],
    );
    assert.deepInclude(yield* de.cofre.estado, { host: null, logins: 1, items: 1, move: null });
  }),
);

it.effect.each(["gone", "damaged", "of another machine"] as const)(
  "an arrival that is $0 is never said to be in use, and the vault stays where it was",
  (caso) =>
    Effect.gen(function* () {
      const { rede, ligar, de, para } = yield* montar();
      const pasta = NodePath.join(para.baseDir, "userdata", "joca-cofre");
      const chegada = NodePath.join(pasta, "chegada.bin");
      rede.cortar = (args): Corte => (opDe(args) === "ativar" ? "pedido" : "nada");
      const outra = yield* rede.ligar("outra", NodePath.join(para.baseDir, "outra"));
      yield* outra.cofre.guardarItem({ kind: "pin", label: "Dela", sites: [], secret: "2222" });
      yield* mudarDeCasa(outra, para);
      const daOutra = yield* Effect.promise(() => NodeFSP.readFile(chegada));
      yield* Effect.promise(() => NodeFSP.rm(NodePath.join(pasta, "chegada.json")));
      yield* mudarDeCasa(de, para);
      yield* Effect.promise(async () => {
        if (caso === "gone") return NodeFSP.rm(chegada);
        const bytes = caso === "damaged" ? await NodeFSP.readFile(chegada) : daOutra;
        if (caso === "damaged") bytes[bytes.length - 5]! ^= 1;
        await NodeFSP.writeFile(chegada, bytes);
      });
      rede.cortar = () => "nada";
      yield* de.cofre.varrerMudancas;
      const depois = yield* ligar();
      assert.deepStrictEqual(yield* casas([depois.de, depois.para]), [depois.de.id]);
      assert.isNull((yield* depois.de.cofre.estado).move);
    }),
);

it.effect("a second vault waits while another is still arriving, and neither is lost", () =>
  Effect.gen(function* () {
    const { rede, de, para } = yield* montar();
    const outra = yield* rede.ligar("outra", NodePath.join(para.baseDir, "outra"));
    yield* outra.cofre.guardarItem({ kind: "pin", label: "Dela", sites: [], secret: "2222" });
    rede.cortar = (args): Corte => (opDe(args) === "ativar" ? "pedido" : "nada");
    yield* mudarDeCasa(de, para);
    rede.cortar = () => "nada";
    assert.strictEqual((yield* mudarDeCasa(outra, para))._tag, "Failure");
    assert.deepInclude(yield* outra.cofre.estado, { host: null, items: 1, move: null });
    yield* de.cofre.varrerMudancas;
    assert.deepStrictEqual(yield* casas([de, para]), [para.id]);
  }),
);

it.effect("a vault that does not open in the other machine is not pushed aside", () =>
  Effect.gen(function* () {
    const { ligar, para } = yield* montar();
    yield* para.cofre.guardarItem({ kind: "pin", label: "Dela", sites: [], secret: "2222" });
    const ficheiro = NodePath.join(para.baseDir, "userdata", "joca-cofre", "cofre.bin");
    const estragado = Buffer.from("not a vault this key opens");
    yield* Effect.promise(() => NodeFSP.writeFile(ficheiro, estragado));
    const depois = yield* ligar();
    const fim = yield* mudarDeCasa(depois.de, depois.para);
    assert.strictEqual(fim._tag, "Failure");
    assert.isTrue((yield* Effect.promise(() => NodeFSP.readFile(ficheiro))).equals(estragado));
    assert.strictEqual((yield* depois.de.cofre.estado).items, 1);
  }),
);

it.effect("says it moved when only the tidying up here failed, and tidies up later", () =>
  Effect.gen(function* () {
    const { rede, de, para } = yield* montar();
    const pasta = NodePath.join(de.baseDir, "userdata", "joca-cofre");
    const casa = NodePath.join(pasta, "maquina.json");
    rede.cortar = (args): Corte => {
      // A folder where the file goes: this machine cannot write down who has the vault now.
      if (opDe(args) === "ativar") NodeFS.mkdirSync(NodePath.join(casa, "x"), { recursive: true });
      return "nada";
    };
    const fim = yield* mudarDeCasa(de, para);
    assert.strictEqual(fim._tag, "Success");
    yield* Effect.promise(() => NodeFSP.rm(casa, { recursive: true }));
    yield* de.cofre.varrerMudancas;
    assert.deepStrictEqual(yield* casas([de, para]), [para.id]);
    assert.isNull((yield* de.cofre.estado).move);
  }),
);

const pastaDe = (maquina: MaquinaDeTeste) =>
  NodePath.join(maquina.baseDir, "userdata", "joca-cofre");
const pin = (label: string) => ({ kind: "pin", label, sites: [], secret: "1111" }) as const;
const nomes = (maquina: MaquinaDeTeste) =>
  maquina.cofre.itens.pipe(Effect.map(({ items }) => items.map(({ label }) => label)));

it.effect("a vault that goes and comes back is whole, even past a version nobody can read", () =>
  Effect.gen(function* () {
    const { de, para } = yield* montar();
    // A folder with that name does not read as a file.
    yield* Effect.promise(() =>
      NodeFSP.mkdir(NodePath.join(pastaDe(de), "cofre.bin.antes-da-reposicao-1")),
    );
    assert.strictEqual((yield* mudarDeCasa(de, para))._tag, "Success");
    assert.isNull((yield* de.cofre.estado).move);
    assert.lengthOf(de.avisos, 1);
    yield* para.cofre.guardarItem(pin("GuardadoLa"));
    assert.strictEqual((yield* mudarDeCasa(para, de))._tag, "Success");
    yield* de.cofre.varrerMudancas;
    yield* para.cofre.varrerMudancas;
    assert.deepStrictEqual(yield* nomes(de), ["Porta", "GuardadoLa"]);
    assert.isNull((yield* de.cofre.estado).host);
  }),
);

it.effect("the owner is told once, even when `mudanca.json` is still there after a restart", () =>
  Effect.gen(function* () {
    const { rede, ligar, de, para } = yield* montar();
    const pasta = pastaDe(de);
    const ficheiro = NodePath.join(pasta, "mudanca.json");
    yield* Effect.promise(() =>
      NodeFSP.copyFile(
        NodePath.join(pasta, "cofre.bin"),
        NodePath.join(pasta, "cofre.bin.antes-da-reposicao-1"),
      ),
    );
    let guardada = "";
    rede.cortar = (args): Corte => {
      if (opDe(args) === "ativar") guardada = NodeFS.readFileSync(ficheiro, "utf8");
      return "nada";
    };
    yield* mudarDeCasa(de, para);
    assert.lengthOf(de.avisos, 1);
    for (const [avisado, avisos] of [
      [false, 1],
      [true, 0],
    ] as const) {
      const mudanca = { ...JSON.parse(guardada), estado: "entregue", avisado };
      yield* Effect.promise(() => NodeFSP.writeFile(ficheiro, JSON.stringify(mudanca)));
      const outra = yield* ligar();
      assert.lengthOf(outra.de.avisos, avisos);
      assert.isFalse(NodeFS.existsSync(ficheiro));
    }
  }),
);

it.effect("nothing arrives where a move that left is not settled, and it does once it is", () =>
  Effect.gen(function* () {
    const { rede, de, para } = yield* montar();
    const casa = NodePath.join(pastaDe(de), "maquina.json");
    rede.cortar = (args): Corte => {
      if (opDe(args) === "ativar") NodeFS.mkdirSync(NodePath.join(casa, "x"), { recursive: true });
      return "nada";
    };
    yield* mudarDeCasa(de, para);
    rede.cortar = () => "nada";
    const cedo = yield* mudarDeCasa(para, de);
    assert.include(cedo._tag === "Failure" ? cedo.failure.detail : "", "still finishing a move");
    assert.deepStrictEqual(yield* nomes(para), ["Porta"]);
    // This time it can be settled there and then, before any sweep.
    yield* Effect.promise(() => NodeFSP.rm(casa, { recursive: true }));
    assert.strictEqual((yield* mudarDeCasa(para, de))._tag, "Success");
    yield* de.cofre.varrerMudancas;
    assert.deepStrictEqual(yield* casas([de, para]), [de.id]);
  }),
);

it.effect("tidying up removes only the exact file that was handed over", () =>
  Effect.gen(function* () {
    const { rede, de, para } = yield* montar();
    rede.cortar = (args): Corte => (opDe(args) === "ativar" ? "resposta" : "nada");
    yield* mudarDeCasa(de, para);
    rede.cortar = () => "nada";
    const outro = Buffer.from("a vault that got here in a way nobody thought of");
    yield* Effect.promise(() => NodeFSP.writeFile(NodePath.join(pastaDe(de), "cofre.bin"), outro));
    yield* de.cofre.varrerMudancas;
    const guardados = (yield* Effect.promise(() => NodeFSP.readdir(pastaDe(de)))).filter((nome) =>
      nome.startsWith("cofre.bin"),
    );
    assert.isTrue(guardados.every((nome) => nome.startsWith("cofre.bin.antes-da-mudanca-")));
    const conteudos = guardados.map((nome) =>
      NodeFS.readFileSync(NodePath.join(pastaDe(de), nome)),
    );
    assert.isTrue(conteudos.some((bytes) => bytes.equals(outro)));
    assert.deepStrictEqual(
      de.avisos.map(({ title }) => title),
      ["Ficou nesta máquina um cofre que não foi apagado"],
    );
    assert.deepStrictEqual(yield* nomes(para), ["Porta"]);
  }),
);

it.effect("after a move cancelled without an answer, the same machine can try again at once", () =>
  Effect.gen(function* () {
    const { rede, de, para } = yield* montar();
    rede.cortar = (args): Corte =>
      ["ativar", "cancelar"].includes(opDe(args) ?? "") ? "pedido" : "nada";
    yield* mudarDeCasa(de, para);
    const moveId = (yield* de.cofre.estado).move!.id;
    yield* de.cofre.cancelarMudanca({ moveId, proof: yield* de.provar("moveCancel", moveId) });
    rede.cortar = () => "nada";
    assert.strictEqual((yield* mudarDeCasa(de, para))._tag, "Success");
    assert.deepStrictEqual(yield* casas([de, para]), [para.id]);
  }),
);

it.effect("an old copy that opens again tells both machines which one is newer", () =>
  Effect.gen(function* () {
    const { rede, de, para } = yield* montar();
    const terceira = yield* rede.ligar("terceira", NodePath.join(para.baseDir, "terceira"));
    rede.cortar = (args): Corte => (opDe(args) === "ativar" ? "resposta" : "nada");
    yield* mudarDeCasa(de, para);
    rede.cortar = () => "nada";
    yield* mudarDeCasa(para, terceira);
    yield* mudarDeCasa(terceira, para);
    yield* de.cofre.varrerMudancas;
    assert.deepStrictEqual(yield* casas([de, para, terceira]), [de.id, para.id]);
    assert.include(de.avisos.at(-1)?.body, `está em «${para.id}»`);
    assert.include(para.avisos.at(-1)?.title, "a mais recente é a desta máquina");
  }),
);

it.effect("a request sent again by somebody else runs once and in one machine only", () =>
  Effect.gen(function* () {
    const { rede, de, para } = yield* montar();
    const terceira = yield* rede.ligar(
      "terceira",
      NodePath.join(NodePath.dirname(de.baseDir), "t"),
    );
    yield* para.cofre.definirHost(de.id);
    yield* para.cofre.guardarItem({ kind: "pin", label: "Dois", sites: [], secret: "2222" });
    const { args } = rede.chamadas.findLast((chamada) => "envelope" in chamada.args)!;
    const itens = de.cofre.itens.pipe(Effect.map(({ items }) => items.length));
    assert.strictEqual(yield* itens, 2);
    const minha = novaChaveDePares().publicaSpki;
    for (const alvo of [de, terceira]) {
      const resposta = yield* rede.entregar(alvo, { ...args, replyKey: minha }).pipe(Effect.result);
      assert.notInclude(JSON.stringify(resposta), '"envelope"');
    }
    assert.strictEqual(yield* itens, 2);
  }),
);
