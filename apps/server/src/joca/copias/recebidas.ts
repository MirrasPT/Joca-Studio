// oxlint-disable effecttsgo/node-builtin-import -- Plain files of any size, appended piece by piece.
// Joca Studio — as cópias que outras máquinas guardam aqui, em `<stateDir>/joca-copias/recebidas/`, uma
// pasta por máquina de origem, com o nome da chave que assinou os pedidos (`cofre/pedidos.ts`). Só essa
// máquina escreve e apaga na sua pasta. Listar e ler ficam abertos às outras máquinas ligadas, porque uma
// máquina reposta tem outra chave e precisa das cópias da antiga; já vêm cifradas e só a frase as abre.
// Uma cópia só aparece depois de chegar inteira (resumo confirmado).
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeStreamPromises from "node:stream/promises";
import * as NodeFS from "node:fs";

import * as Schema from "effect/Schema";

import { IMPRESSAO } from "../cofre/pedidos.ts";
import { EXTENSAO, FOLGA, lerCabecalho } from "./formato.ts";
import { ErroDeCopia } from "./seccoes.ts";

export const PEDACO = 1024 * 1024;
// A link can make new machine keys at will, so there is a limit for each and one for all of them.
const MAX_COPIAS_POR_MAQUINA = 80;
const MAX_MAQUINAS = 20;
/** A transfer with no new piece for this long is over. */
const PARADA_MS = 10 * 60 * 1000;
const A_CHEGAR = ".a-chegar";
const NOME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,150}\.jocacopia$/;

const Id = Schema.String.check(Schema.isPattern(/^[0-9a-f-]{36}$/));
const Nome = Schema.String.check(Schema.isMaxLength(300));
export const PedidoDeCopia = Schema.Union([
  Schema.Struct({ op: Schema.Literal("comecar"), id: Id, tamanho: Schema.Number }),
  Schema.Struct({
    op: Schema.Literal("juntar"),
    id: Id,
    posicao: Schema.Number,
    dados: Schema.String.check(Schema.isMaxLength(1_500_000)),
  }),
  Schema.Struct({ op: Schema.Literal("acabar"), id: Id, nome: Nome, resumo: Schema.String }),
  Schema.Struct({ op: Schema.Literal("largar"), id: Id }),
  Schema.Struct({ op: Schema.Literal("listar") }),
  Schema.Struct({ op: Schema.Literal("ler"), nome: Nome, posicao: Schema.Number }),
  Schema.Struct({ op: Schema.Literal("apagar"), nome: Nome }),
]);
export type PedidoDeCopia = typeof PedidoDeCopia.Type;

export const CopiaListada = Schema.Struct({
  nome: Schema.String,
  criadaEm: Schema.String,
  ambiente: Schema.String,
  /** The key of the machine that made it. */
  maquina: Schema.String,
  comCofre: Schema.Boolean,
  tamanho: Schema.Number,
});
export type CopiaListada = typeof CopiaListada.Type;
export const RespostaDeCopia = Schema.Struct({
  copias: Schema.optional(Schema.Array(CopiaListada)),
  dados: Schema.optional(Schema.String),
  /** Closed list: a peer never sends a path or a system message. */
  erro: Schema.optional(Schema.Literals(["destino", "espaco", "estragada"])),
});
export type RespostaDeCopia = typeof RespostaDeCopia.Type;

export const PEDIDOS_DE_LEITURA: ReadonlySet<PedidoDeCopia["op"]> = new Set(["listar", "ler"]);

export const resumoDoFicheiro = async (ficheiro: string): Promise<string> => {
  const resumo = NodeCrypto.createHash("sha256");
  await NodeStreamPromises.pipeline(NodeFS.createReadStream(ficheiro), resumo);
  return resumo.digest("hex");
};

/** Every copy directly in a folder, newest first. What does not read as one is left out. */
export const listarPasta = async (
  pasta: string,
  prefixo = "",
): Promise<ReadonlyArray<CopiaListada>> => {
  const copias: Array<CopiaListada> = [];
  for (const entrada of await NodeFSP.readdir(pasta, { withFileTypes: true })) {
    if (!entrada.isFile() || !entrada.name.endsWith(EXTENSAO)) continue;
    const caminho = NodePath.join(pasta, entrada.name);
    try {
      const { cabecalho } = await lerCabecalho(caminho);
      const { size } = await NodeFSP.stat(caminho);
      copias.push({
        nome: `${prefixo}${entrada.name}`,
        criadaEm: cabecalho.criadaEm,
        ambiente: cabecalho.ambiente,
        maquina: cabecalho.maquina,
        comCofre: cabecalho.comCofre,
        tamanho: size,
      });
    } catch (cause) {
      if (!(cause instanceof ErroDeCopia)) throw cause;
    }
  }
  return copias.sort((a, b) => b.criadaEm.localeCompare(a.criadaEm));
};

interface ACaminho {
  readonly id: string;
  readonly tamanho: number;
  readonly mexeuEm: number;
}

export const fazerRecebidas = (
  raiz: string,
  /** Tests: a disk of another size. */
  livreEm: (pasta: string) => Promise<number> = async (pasta) => {
    const disco = await NodeFSP.statfs(pasta);
    return disco.bavail * disco.bsize;
  },
) => {
  const aChegar = (id: string) => NodePath.join(raiz, A_CHEGAR, id);
  /** One transfer at a time for each machine. What a restart cut is not here and starts again. */
  const aCaminho = new Map<string, ACaminho>();
  const oDe = (quem: string, id: string) => {
    const este = aCaminho.get(quem);
    if (este?.id !== id) throw new ErroDeCopia("estragada", "That transfer is not under way.");
    return este;
  };
  const largar = async (quem: string) => {
    const este = aCaminho.get(quem);
    aCaminho.delete(quem);
    if (este !== undefined) await NodeFSP.rm(aChegar(este.id), { force: true });
  };
  const pastas = async () =>
    (
      await NodeFSP.readdir(raiz, { withFileTypes: true }).catch((cause: NodeJS.ErrnoException) => {
        if (cause.code === "ENOENT") return [];
        throw cause;
      })
    ).filter((entrada) => entrada.isDirectory() && IMPRESSAO.test(entrada.name));

  /** The announced size counts from the start, so transfers under way cannot pass the limits. */
  const exigirLugar = async (quem: string, tamanho: number) => {
    const maquinas = (await pastas()).map(({ name }) => name);
    if (
      !maquinas.includes(quem) &&
      new Set([...maquinas, ...aCaminho.keys()]).size >= MAX_MAQUINAS
    ) {
      throw new ErroDeCopia("espaco", "Too many machines keep backups here.");
    }
    let guardado = 0;
    let deQuem = 0;
    for (const maquina of maquinas) {
      const nomes = await NodeFSP.readdir(NodePath.join(raiz, maquina));
      if (maquina === quem && nomes.length >= MAX_COPIAS_POR_MAQUINA) {
        throw new ErroDeCopia("espaco", "This machine keeps too many backups here.");
      }
      for (const nome of nomes) {
        const { size } = await NodeFSP.stat(NodePath.join(raiz, maquina, nome));
        guardado += size;
        if (maquina === quem) deQuem += size;
      }
    }
    let prometido = 0;
    for (const outro of aCaminho.values()) prometido += outro.tamanho;
    const livre = await livreEm(raiz);
    // All the backups together take at most half of the disk they can use; one machine, half of that.
    const total = (guardado + livre) / 2;
    if (
      livre < prometido + tamanho + FOLGA ||
      guardado + prometido + tamanho > total ||
      deQuem + tamanho > total / 2
    ) {
      throw new ErroDeCopia("espaco", "Not enough room for this backup.");
    }
  };
  const caminhoDe = (nome: string) => {
    const [maquina = "", ficheiro = "", ...resto] = nome.split("/");
    if (resto.length > 0 || !IMPRESSAO.test(maquina) || !NOME.test(ficheiro)) {
      throw new ErroDeCopia("destino", "Not a copy kept here.");
    }
    return { maquina, caminho: NodePath.join(raiz, maquina, ficheiro) };
  };

  const fazer = async (pedido: PedidoDeCopia, quem: string): Promise<RespostaDeCopia> => {
    switch (pedido.op) {
      case "comecar": {
        const pasta = NodePath.join(raiz, A_CHEGAR);
        await NodeFSP.mkdir(pasta, { recursive: true, mode: 0o700 });
        // oxlint-disable-next-line effecttsgo/global-date -- Only how long ago the last piece came.
        const agora = Date.now();
        for (const [maquina, outro] of aCaminho) {
          if (maquina === quem || agora - outro.mexeuEm > PARADA_MS) await largar(maquina);
        }
        const vivos = new Set([...aCaminho.values()].map(({ id }) => id));
        for (const antigo of await NodeFSP.readdir(pasta)) {
          if (!vivos.has(antigo)) await NodeFSP.rm(NodePath.join(pasta, antigo), { force: true });
        }
        if (!Number.isSafeInteger(pedido.tamanho) || pedido.tamanho <= 0) {
          throw new ErroDeCopia("estragada", "Say how big the backup is.");
        }
        await exigirLugar(quem, pedido.tamanho);
        aCaminho.set(quem, { id: pedido.id, tamanho: pedido.tamanho, mexeuEm: agora });
        await NodeFSP.writeFile(aChegar(pedido.id), "", { flag: "wx", mode: 0o600 });
        return {};
      }
      case "juntar": {
        const este = oDe(quem, pedido.id);
        const dados = Buffer.from(pedido.dados, "base64");
        if (pedido.posicao + dados.length > este.tamanho) {
          throw new ErroDeCopia("estragada", "The backup is bigger than it said.");
        }
        // oxlint-disable-next-line effecttsgo/global-date -- Only how long ago the last piece came.
        aCaminho.set(quem, { ...este, mexeuEm: Date.now() });
        const ficheiro = await NodeFSP.open(aChegar(pedido.id), "r+");
        try {
          const { size } = await ficheiro.stat();
          // A repeated piece writes the same bytes again; a gap is refused.
          if (pedido.posicao > size || pedido.posicao < 0) {
            throw new ErroDeCopia("estragada", "A piece of the backup is missing.");
          }
          await ficheiro.write(dados, 0, dados.length, pedido.posicao);
        } finally {
          await ficheiro.close();
        }
        return {};
      }
      case "acabar": {
        const temporario = aChegar(oDe(quem, pedido.id).id);
        if ((await resumoDoFicheiro(temporario)) !== pedido.resumo) {
          throw new ErroDeCopia("estragada", "The backup did not arrive whole.");
        }
        const { cabecalho } = await lerCabecalho(temporario);
        if (cabecalho.maquina !== quem) {
          throw new ErroDeCopia("estragada", "This backup belongs to another machine.");
        }
        const destino = caminhoDe(`${quem}/${pedido.nome}`).caminho;
        await NodeFSP.mkdir(NodePath.dirname(destino), { recursive: true, mode: 0o700 });
        const aberto = await NodeFSP.open(temporario, "r+");
        await aberto.sync().finally(() => aberto.close());
        await NodeFSP.rename(temporario, destino);
        aCaminho.delete(quem);
        return {};
      }
      case "largar":
        if (aCaminho.get(quem)?.id === pedido.id) await largar(quem);
        return {};
      case "listar": {
        const copias: Array<CopiaListada> = [];
        for (const { name } of await pastas()) {
          copias.push(...(await listarPasta(NodePath.join(raiz, name), `${name}/`)));
        }
        return { copias: copias.sort((a, b) => b.criadaEm.localeCompare(a.criadaEm)) };
      }
      case "ler": {
        const ficheiro = await NodeFSP.open(caminhoDe(pedido.nome).caminho, "r");
        try {
          const { buffer, bytesRead } = await ficheiro.read(
            Buffer.alloc(PEDACO),
            0,
            PEDACO,
            pedido.posicao,
          );
          return { dados: buffer.toString("base64", 0, bytesRead) };
        } finally {
          await ficheiro.close();
        }
      }
      case "apagar": {
        const { caminho, maquina } = caminhoDe(pedido.nome);
        if (maquina !== quem) throw new ErroDeCopia("destino", "That backup is another machine's.");
        await NodeFSP.rm(caminho, { force: true });
        return {};
      }
    }
  };

  // One at a time: the limits count what the others are doing.
  let fila: Promise<unknown> = Promise.resolve();
  const porOrdem = (pedido: PedidoDeCopia, quem: string) => {
    const feito = fila.then(() => fazer(pedido, quem));
    fila = feito.catch(() => {});
    return feito;
  };

  /** Never rejects. `quem`: the key that signed the request. */
  return (pedido: PedidoDeCopia, quem: string): Promise<RespostaDeCopia> =>
    (PEDIDOS_DE_LEITURA.has(pedido.op) ? fazer(pedido, quem) : porOrdem(pedido, quem)).catch(
      (cause: unknown) => ({
        erro:
          cause instanceof ErroDeCopia &&
          (cause.motivo === "espaco" || cause.motivo === "estragada")
            ? cause.motivo
            : (cause as NodeJS.ErrnoException)?.code === "ENOSPC"
              ? "espaco"
              : "destino",
      }),
    );
};
