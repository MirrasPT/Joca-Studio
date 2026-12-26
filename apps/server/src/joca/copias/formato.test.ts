// oxlint-disable effecttsgo/node-builtin-import -- Real files, changed byte by byte.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterEach, assert, beforeEach, it } from "@effect/vitest";

import { embrulhar } from "../cofre/recuperacao/frase.ts";
import {
  type CabecalhoDaCopia,
  escreverCopia,
  ficheiroDaMemoria,
  lerCabecalho,
  lerCopia,
  nomeSeguro,
} from "./formato.ts";
import { ErroDeCopia, type FicheiroDaCopia } from "./seccoes.ts";

const SEGREDO = "Hunter2-Teste";
let pasta: string;
beforeEach(async () => {
  pasta = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "joca-copia-"));
});
afterEach(() => NodeFSP.rm(pasta, { recursive: true, force: true }));

const chave = NodeCrypto.randomBytes(32);
// Random, so gzip leaves it larger than two sealed blocks.
const grande = new Uint8Array(NodeCrypto.randomBytes(2_600_000));

const escrever = async (nome = "a.jocacopia", extra: ReadonlyArray<FicheiroDaCopia> = []) => {
  const cabecalho: CabecalhoDaCopia = {
    formato: "joca-copia",
    versao: 1,
    id: "copia-1",
    criadaEm: "2026-12-22T10:00:00.000Z",
    ambiente: "env-a",
    maquina: "a".repeat(64),
    comCofre: true,
    frase: await embrulhar(NodeCrypto.randomBytes(16), NodeCrypto.randomBytes(32)),
  };
  const destino = NodePath.join(pasta, nome);
  await escreverCopia({
    destino,
    cabecalho,
    chave,
    manifesto: {
      app: "0.0.1",
      maquina: "Portátil de teste",
      seccoes: [
        { id: "cofre", versao: 1, itens: 1 },
        { id: "conversas", versao: 1, itens: 2 },
      ],
    },
    seccoes: [
      {
        id: "cofre",
        exportada: {
          itens: 1,
          ficheiros: [ficheiroDaMemoria("cofre.json", Buffer.from(SEGREDO))],
        },
      },
      {
        id: "conversas",
        exportada: {
          itens: 2,
          ficheiros: [
            ficheiroDaMemoria("base.sqlite", grande),
            ficheiroDaMemoria("anexos/vazio.bin", new Uint8Array()),
            ...extra,
          ],
        },
      },
    ],
  });
  return destino;
};

const abrir = async (ficheiro: string, com: Uint8Array = chave, para = "fora") =>
  lerCopia({
    ficheiro,
    aberta: await lerCabecalho(ficheiro),
    chave: com,
    extrairPara: NodePath.join(pasta, para),
    emMemoria: new Set(["cofre"]),
  });

const motivoDe = (promessa: Promise<unknown>) =>
  promessa.then(
    () => "abriu",
    (cause: unknown) => (cause instanceof ErroDeCopia ? cause.motivo : String(cause)),
  );

it("gives back every byte, and never writes a secret section to disk", async () => {
  const ficheiro = await escrever();
  assert.notInclude((await NodeFSP.readFile(ficheiro)).toString("latin1"), SEGREDO);
  assert.notInclude((await NodeFSP.readFile(ficheiro)).toString("utf8"), "Portátil de teste");
  const { manifesto, memoria } = await abrir(ficheiro);
  assert.strictEqual(manifesto.maquina, "Portátil de teste");
  assert.strictEqual(
    Buffer.from(memoria.get("cofre")!.get("cofre.json")!).toString("utf8"),
    SEGREDO,
  );
  assert.deepStrictEqual(await NodeFSP.readdir(NodePath.join(pasta, "fora")), ["conversas"]);
  const lido = await NodeFSP.readFile(NodePath.join(pasta, "fora", "conversas", "base.sqlite"));
  assert.isTrue(lido.equals(grande));
  const vazio = NodePath.join(pasta, "fora", "conversas", "anexos", "vazio.bin");
  assert.strictEqual((await NodeFSP.stat(vazio)).size, 0);
});

it("refuses a changed, cut, reordered or extended copy, and another key", async () => {
  const ficheiro = await escrever();
  const bytes = await NodeFSP.readFile(ficheiro);
  const inicio = bytes.indexOf(10) + 1;
  const bloco = 1024 * 1024 + 16;
  const mexido = (onde: number) => {
    const novo = Buffer.from(bytes);
    novo[onde] = novo[onde]! ^ 1;
    return novo;
  };
  const casos: Record<string, Buffer> = {
    primeiro: mexido(inicio + 5),
    meio: mexido(inicio + bloco + 100),
    fim: mexido(bytes.length - 1),
    // One digit of the date in the clear header.
    cabecalho: Buffer.from(
      bytes.toString("latin1").replace("2026-12-22T10", "2026-12-23T10"),
      "latin1",
    ),
    cortadoNoBloco: bytes.subarray(0, inicio + bloco),
    cortadoAMeio: bytes.subarray(0, bytes.length - 50),
    soCabecalho: bytes.subarray(0, inicio),
    trocado: Buffer.concat([
      bytes.subarray(0, inicio),
      bytes.subarray(inicio + bloco, inicio + 2 * bloco),
      bytes.subarray(inicio, inicio + bloco),
      bytes.subarray(inicio + 2 * bloco),
    ]),
    acrescentado: Buffer.concat([bytes, bytes.subarray(-200)]),
    outraCoisa: Buffer.from("isto não é uma cópia\n"),
  };
  for (const [nome, conteudo] of Object.entries(casos)) {
    const caminho = NodePath.join(pasta, `${nome}.jocacopia`);
    await NodeFSP.writeFile(caminho, conteudo);
    assert.strictEqual(await motivoDe(abrir(caminho, chave, nome)), "estragada", nome);
  }
  assert.strictEqual(
    await motivoDe(abrir(ficheiro, NodeCrypto.randomBytes(32), "outra")),
    "estragada",
  );
});

it("says when a copy comes from a newer app", async () => {
  const caminho = NodePath.join(pasta, "nova.jocacopia");
  await NodeFSP.writeFile(caminho, '{"formato":"joca-copia","versao":2}\nabc');
  assert.strictEqual(await motivoDe(lerCabecalho(caminho)), "versao");
});

it("never writes outside the folder it was given", async () => {
  for (const nome of ["../fora", "a/../../b", "/etc/x", "C:/x", "a\\b", "a:b", "a/.", "", "x."]) {
    assert.isFalse(nomeSeguro(nome), nome);
  }
  assert.isTrue(nomeSeguro("anexos/thread-a.png"));
  await escrever("mau.jocacopia", [ficheiroDaMemoria("../x", new Uint8Array(1))]).then(
    () => assert.fail("wrote an unsafe name"),
    () => undefined,
  );
});

it("skips a file that vanished since it was listed", async () => {
  const sumiu: FicheiroDaCopia = {
    nome: "anexos/sumiu.png",
    // oxlint-disable-next-line require-yield -- it fails before its first piece
    ler: async function* () {
      throw Object.assign(new Error("gone"), { code: "ENOENT" });
    },
  };
  await abrir(await escrever("b.jocacopia", [sumiu]));
  assert.deepStrictEqual(await NodeFSP.readdir(NodePath.join(pasta, "fora/conversas/anexos")), [
    "vazio.bin",
  ]);
});

it("a small copy that opens into a lot fills neither the memory nor the disk", async () => {
  // Each one is under the limit; together they are not.
  const zeros = new Uint8Array(1024 * 1024);
  const muitos = ["a", "b", "c", "d"].map((nome): FicheiroDaCopia => ({
    nome: `${nome}.bin`,
    ler: async function* () {
      for (let i = 0; i < 25; i += 1) yield zeros;
    },
  }));
  const ficheiro = await escrever("cheia.jocacopia", muitos);
  assert.isBelow((await NodeFSP.stat(ficheiro)).size, 4_000_000);
  const aberta = await lerCabecalho(ficheiro);
  const abrir = (opcoes: Pick<Parameters<typeof lerCopia>[0], "emMemoria" | "exigirEspaco">) =>
    lerCopia({ ficheiro, aberta, chave, extrairPara: NodePath.join(pasta, "conteudo"), ...opcoes })
      .then(() => "aceitou")
      .catch((cause: unknown) => (cause instanceof ErroDeCopia ? cause.motivo : String(cause)));

  assert.strictEqual(await abrir({ emMemoria: new Set(["conversas"]) }), "estragada");

  // Enough room when it starts, and less while it is taken out.
  let pedidos = 0;
  const exigirEspaco = async () => {
    pedidos += 1;
    if (pedidos > 1) throw new ErroDeCopia("espaco", "Full.");
  };
  assert.strictEqual(await abrir({ emMemoria: new Set(["cofre"]), exigirEspaco }), "espaco");
});
