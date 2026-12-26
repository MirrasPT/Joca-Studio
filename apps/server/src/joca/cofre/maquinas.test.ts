// oxlint-disable effecttsgo/node-builtin-import -- Real folders for two machines.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterEach, assert, beforeEach, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";

import { fazerRede, type MaquinaDeTeste, mudarDeCasa, opDe, tudoEm } from "../copias/testkit.ts";

let raiz: string;
beforeEach(async () => {
  raiz = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "joca-maquinas-"));
});
afterEach(() => NodeFSP.rm(raiz, { recursive: true, force: true }));

const guardar = (maquina: MaquinaDeTeste, username: string, password: string) =>
  maquina.cofre.executar({ op: "guardar", origin: "https://loja.test", username, password });

const montar = Effect.fn("montar")(function* (onde = raiz) {
  yield* TestClock.setTime(Date.parse("2026-12-22T10:00:00.000Z"));
  const rede = fazerRede();
  const de = yield* rede.ligar("de", NodePath.join(onde, "de"));
  const para = yield* rede.ligar("para", NodePath.join(onde, "para"));
  yield* guardar(de, "maria", "Hunter2-Teste");
  yield* guardar(de, "rui", "Outra-Teste");
  yield* de.cofre.guardarItem({ kind: "pin", label: "Porta", sites: [], secret: "7391-pin" });
  yield* de.cofre.guardarItem({
    kind: "personal",
    label: "Eu",
    sites: [],
    personal: { name: "Maria" },
  });
  yield* TestClock.adjust("1 minute");
  return { rede, de, para };
});

/** The answer of the last step was lost, and the owner opened the old copy by force. */
const comDuasCasas = Effect.fn("comDuasCasas")(function* (onde = raiz) {
  const { rede, de, para } = yield* montar(onde);
  let caiu = false;
  rede.cortar = (args) => {
    if (caiu) return "pedido";
    if (opDe(args) !== "ativar") return "nada";
    caiu = true;
    return "resposta";
  };
  yield* mudarDeCasa(de, para);
  const moveId = (yield* de.cofre.estado).move!.id;
  yield* de.cofre.cancelarMudanca({ moveId, proof: yield* de.provar("moveCancel", moveId) });
  rede.cortar = () => "nada";
  yield* TestClock.adjust("1 minute");
  yield* guardar(para, "ana", "Nova-Teste");
  return { rede, de, para };
});

const abertos = (maquina: MaquinaDeTeste) =>
  maquina.avisos.flatMap(({ chave, status }) => (status === "open" && chave ? [chave] : []));

it.effect("two machines with the same vault are told apart, and nothing is chosen", () =>
  Effect.gen(function* () {
    const { rede, de, para } = yield* comDuasCasas();
    yield* de.cofre.varrerMaquinas;
    yield* de.cofre.varrerMaquinas;
    assert.deepStrictEqual(abertos(de), ["cofre-gemea:env-para"]);
    const aviso = de.avisos.at(-1)!;
    assert.include(aviso.body, "«de», esta máquina: 4 entradas. «env-para»: 5 entradas.");
    assert.include(aviso.body, "A alteração mais recente está em «env-para».");
    const { twin } = yield* de.cofre.estado;
    assert.deepStrictEqual(
      [twin?.machine.environmentId, twin?.here.entries, twin?.there.entries],
      [para.id, 4, 5],
    );
    assert.strictEqual((yield* de.cofre.estado).logins, 2);
    assert.strictEqual((yield* para.cofre.estado).logins, 3);

    // Off: what was known stays known.
    rede.cortar = () => "pedido";
    yield* TestClock.adjust("11 minutes");
    yield* de.cofre.varrerMaquinas;
    assert.isDefined((yield* de.cofre.estado).twin);
    // Nor can the owner give this one up for a copy that does not answer.
    yield* de.cofre.definirHost(para.id).pipe(Effect.flip);
    assert.strictEqual((yield* de.cofre.estado).logins, 2);
  }),
);

it.effect("the owner keeps the other copy, and the one here stays sealed in the folder", () =>
  Effect.gen(function* () {
    const { de, para } = yield* comDuasCasas();
    yield* de.cofre.varrerMaquinas;
    const depois = yield* de.cofre.definirHost(para.id);
    assert.deepStrictEqual([depois.host?.environmentId, depois.twin], [para.id, undefined]);
    assert.strictEqual((yield* para.cofre.estado).logins, 3);
    const pasta = NodePath.join(de.baseDir, "userdata", "joca-cofre");
    const nomes = yield* Effect.promise(() => NodeFSP.readdir(pasta));
    assert.lengthOf(
      nomes.filter((nome) => nome.startsWith("cofre.bin.antes-da-mudanca-")),
      1,
    );
    assert.notInclude(nomes, "cofre.bin");
    // The copy is only given up for the same vault.
    yield* TestClock.adjust("11 minutes");
    yield* para.cofre.varrerMaquinas;
    assert.isUndefined((yield* para.cofre.estado).twin);
  }),
);

it.effect("a link of a machine the vault left: what it had becomes a list, until it is done", () =>
  Effect.gen(function* () {
    const { rede, de, para } = yield* montar();
    yield* mudarDeCasa(de, para);
    yield* TestClock.adjust("1 minute");
    // Changed after it left, so that machine never had it.
    yield* guardar(para, "rui", "Mudada-Teste");
    yield* para.cofre.varrerMaquinas;
    assert.isUndefined((yield* para.cofre.estado).toChange);

    rede.desligadas.add(de.id);
    yield* para.cofre.acessoRetirado([]);
    const { toChange } = yield* para.cofre.estado;
    assert.deepStrictEqual(
      toChange?.map(({ kind, machine, name, site }) => [kind, name, site, machine]),
      [
        ["login", "maria", "https://loja.test", "de"],
        ["pin", "Porta", "", "de"],
      ],
    );
    assert.deepStrictEqual(abertos(para), ["cofre-trocas:env-de"]);
    const naPasta = yield* Effect.promise(() => tudoEm(NodePath.join(para.baseDir, "userdata")));
    for (const segredo of ["Hunter2-Teste", "7391-pin", "maria"]) {
      assert.notInclude(naPasta, segredo);
    }

    // It is still there after a restart, and a wrong mark can be undone.
    const outra = yield* rede.ligar("para", para.baseDir);
    const [login, pin] = (yield* outra.cofre.estado).toChange!;
    yield* outra.cofre.marcarTroca({ id: login!.id, done: true });
    yield* outra.cofre.marcarTroca({ id: login!.id, done: false });
    yield* outra.cofre.marcarTroca({ id: login!.id, done: true });
    assert.deepStrictEqual(
      (yield* outra.cofre.estado).toChange?.map(({ done }) => done),
      [true, false],
    );
    assert.isUndefined((yield* outra.cofre.marcarTroca({ id: pin!.id, done: true })).toChange);
    // Done is done: removing the same device from the other list asks for nothing again.
    yield* outra.cofre.acessoRetirado(["de"]);
    assert.isUndefined((yield* outra.cofre.estado).toChange);
  }),
);

it.effect("a device that lost access is matched by name, and the list says so", () =>
  Effect.gen(function* () {
    const { de, para } = yield* montar();
    yield* mudarDeCasa(de, para);
    yield* de.cofre.acessoRetirado([" Env-Para "]);
    const { toChange } = yield* de.cofre.estado;
    assert.isNotEmpty(toChange);
    assert.isTrue(toChange?.every(({ byName }) => byName));
  }),
);

it.effect("the vault's own machine lost access: the names kept from before are the list", () =>
  Effect.gen(function* () {
    const { rede, de, para } = yield* montar();
    yield* mudarDeCasa(de, para);
    rede.nomes.set(para.id, "Casa");
    yield* de.cofre.varrerMaquinas;
    rede.desligadas.add(para.id);
    yield* de.cofre.varrerMaquinas;
    const estado = yield* de.cofre.estado;
    assert.deepStrictEqual(
      estado.toChange?.map(({ name }) => name),
      ["maria", "rui", "Porta"],
    );
    // The link is gone, its name is not.
    assert.strictEqual(estado.host?.label, "Casa");
  }),
);

it.effect("a device where the vault never was asks for nothing", () =>
  Effect.gen(function* () {
    const { de, para } = yield* montar();
    yield* de.cofre.varrerMaquinas;
    yield* de.cofre.acessoRetirado(["para", "Telemóvel"]);
    assert.isUndefined((yield* de.cofre.estado).toChange);
    assert.deepStrictEqual([...abertos(de), ...abertos(para)], []);
  }),
);

it.effect("cut at each change on disk, choosing the other copy never hides what was here", () =>
  Effect.gen(function* () {
    for (const como of ["falha", "cai"] as const) {
      for (let corte = 1; ; corte++) {
        const onde = NodePath.join(raiz, `${como}-${corte}`);
        const { rede, de, para } = yield* comDuasCasas(onde);
        yield* guardar(de, "so-aqui", "So-Aqui-Teste");
        let mudancas = 0;
        rede.disco = (quem) => (quem === de.id && ++mudancas === corte ? como : "nada");
        yield* de.cofre.definirHost(para.id).pipe(Effect.exit);
        rede.disco = () => "nada";
        // After a restart: either this machine still has its own, or the copy put aside is in sight.
        const outra = yield* rede.ligar("de", de.baseDir);
        const estado = yield* outra.cofre.estado;
        const { copies } = yield* outra.cofre.postosDeLado;
        const aVista =
          (estado.host === null && estado.logins === 3) ||
          copies.some(({ entries }) => entries === 5);
        assert.isTrue(aVista, `${como} at change ${corte}: ${JSON.stringify(copies)}`);
        // The copy is listed once, not once more as the file left behind.
        assert.isAtMost(copies.length, 1, `${como} at change ${corte}`);
        if (mudancas < corte) break;
      }
    }
  }),
);

it.effect("two machines choosing each other at once still leave one of them with the vault", () =>
  Effect.gen(function* () {
    const { de, para } = yield* comDuasCasas();
    yield* Effect.all(
      [
        de.cofre.definirHost(para.id).pipe(Effect.exit),
        para.cofre.definirHost(de.id).pipe(Effect.exit),
      ],
      { concurrency: 2 },
    );
    const casas = [(yield* de.cofre.estado).host, (yield* para.cofre.estado).host];
    assert.include(casas, null);
  }),
);

it.effect("two machines with nothing saved cannot point at each other", () =>
  Effect.gen(function* () {
    const rede = fazerRede();
    const de = yield* rede.ligar("de", NodePath.join(raiz, "de"));
    const para = yield* rede.ligar("para", NodePath.join(raiz, "para"));
    yield* Effect.all(
      [
        de.cofre.definirHost(para.id).pipe(Effect.exit),
        para.cofre.definirHost(de.id).pipe(Effect.exit),
      ],
      { concurrency: 2 },
    );
    const casas = [(yield* de.cofre.estado).host, (yield* para.cofre.estado).host];
    assert.include(casas, null);
  }),
);
