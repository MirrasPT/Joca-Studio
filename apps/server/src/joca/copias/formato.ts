// oxlint-disable effecttsgo/node-builtin-import -- Streams, gzip and AES-GCM over files of any size; Effect has none of them.
// Joca Studio — o ficheiro de uma cópia de segurança (`.jocacopia`), versão 1.
//
//   linha 1   cabeçalho JSON em claro: versão, id, data, máquina e o embrulho que a frase abre
//   resto     blocos de 1 MiB cifrados com AES-256-GCM, cada um com a sua marca de 16 bytes
//
// A chave do ficheiro é HKDF(chave da máquina, sal = sha256 do cabeçalho): mexer no cabeçalho muda a
// chave e nada abre. O nonce é a posição do bloco e a marca de «último», por isso cortar, repetir ou
// trocar blocos também não abre. Lá dentro vai um gzip com o manifesto e os ficheiros das secções.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeStream from "node:stream";
import * as NodeStreamPromises from "node:stream/promises";
import * as NodeZlib from "node:zlib";

import * as Schema from "effect/Schema";

import { IMPRESSAO } from "../cofre/pedidos.ts";
import { KDF_DA_FRASE } from "../cofre/recuperacao/frase.ts";
import { ErroDeCopia, type FicheiroDaCopia, type SeccaoExportada } from "./seccoes.ts";

export const EXTENSAO = ".jocacopia";
const BLOCO = 1024 * 1024;
const TAG = 16;
const MAX_CABECALHO = 4096;
const MAX_JSON = 1024 * 1024;
/** For all the files kept in memory together, names included. */
const MAX_EM_MEMORIA = 64 * 1024 * 1024;
/** What a file costs besides its content. */
const POR_FICHEIRO = 4096;
/** Free space is checked again each time this much was written. */
const PASSO_DO_ESPACO = 64 * 1024 * 1024;
export const FOLGA = 512 * 1024 * 1024;

export type ExigirEspaco = (pasta: string, bytes: number) => Promise<void>;
export const exigirEspaco: ExigirEspaco = async (pasta, bytes) => {
  const disco = await NodeFSP.statfs(pasta);
  if (disco.bavail * disco.bsize < bytes + FOLGA) {
    throw new ErroDeCopia("espaco", "Not enough free disk space for this backup.");
  }
};

const Cabecalho = Schema.Struct({
  formato: Schema.Literal("joca-copia"),
  versao: Schema.Literal(1),
  id: Schema.String,
  criadaEm: Schema.String,
  /** For people, to tell machines apart. */
  ambiente: Schema.String,
  /** The key of the machine that made it (`pedidos.ts`): this copy's own key comes from it. */
  maquina: Schema.String.check(Schema.isPattern(IMPRESSAO)),
  /** It has the vault inside. */
  comCofre: Schema.Boolean,
  frase: Schema.Struct({
    kdf: Schema.Literal(KDF_DA_FRASE),
    sal: Schema.String,
    chave: Schema.String,
  }),
});
export type CabecalhoDaCopia = typeof Cabecalho.Type;

const Manifesto = Schema.Struct({
  app: Schema.String,
  /** The machine's name, for people. Sealed: the clear header has only its id. */
  maquina: Schema.String,
  seccoes: Schema.Array(
    Schema.Struct({ id: Schema.String, versao: Schema.Number, itens: Schema.Number }),
  ),
});
export type ManifestoDaCopia = typeof Manifesto.Type;
const Entrada = Schema.Struct({ seccao: Schema.String, nome: Schema.String });

const decodeCabecalho = Schema.decodeUnknownSync(Schema.fromJsonString(Cabecalho));
const decodeFormato = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({ formato: Schema.Literal("joca-copia"), versao: Schema.Number }),
  ),
);
const decodeManifesto = Schema.decodeUnknownSync(Schema.fromJsonString(Manifesto));
const decodeEntrada = Schema.decodeUnknownSync(Schema.fromJsonString(Entrada));

const estragada = () =>
  new ErroDeCopia("estragada", "The backup was changed, is incomplete or is not a backup.");

const chaveDoFicheiro = (chave: Uint8Array, cabecalho: Uint8Array) =>
  Buffer.from(
    NodeCrypto.hkdfSync(
      "sha256",
      chave,
      NodeCrypto.createHash("sha256").update(cabecalho).digest(),
      "joca-copia-v1",
      32,
    ),
  );

const nonceDe = (indice: number, ultimo: boolean) => {
  const nonce = Buffer.alloc(12);
  nonce.writeUInt32BE(indice, 7);
  nonce[11] = ultimo ? 1 : 0;
  return nonce;
};

/** Regroups a stream into blocks of exactly `tamanho`; the last one is shorter and marked. */
async function* emBlocos(fonte: AsyncIterable<Uint8Array>, tamanho: number) {
  let partes: Array<Uint8Array> = [];
  let total = 0;
  for await (const parte of fonte) {
    partes.push(parte);
    total += parte.length;
    if (total <= tamanho) continue;
    let junto = Buffer.concat(partes);
    // One byte always stays behind, so the last block is known to be the last.
    while (junto.length > tamanho) {
      yield { bloco: junto.subarray(0, tamanho), ultimo: false };
      junto = junto.subarray(tamanho);
    }
    partes = [junto];
    total = junto.length;
  }
  yield { bloco: Buffer.concat(partes), ultimo: true };
}

const comTamanho = (dados: Uint8Array) => {
  const tamanho = Buffer.alloc(4);
  tamanho.writeUInt32BE(dados.length);
  return Buffer.concat([tamanho, dados]);
};
const FIM = Buffer.alloc(4);
const json = (valor: unknown) => comTamanho(Buffer.from(JSON.stringify(valor), "utf8"));

const naoExiste = (cause: unknown) =>
  typeof cause === "object" && cause !== null && "code" in cause && cause.code === "ENOENT";

async function* conteudo(
  manifesto: ManifestoDaCopia,
  seccoes: ReadonlyArray<{ readonly id: string; readonly exportada: SeccaoExportada }>,
) {
  yield json(manifesto);
  for (const { id, exportada } of seccoes) {
    for await (const ficheiro of exportada.ficheiros) {
      if (!nomeSeguro(ficheiro.nome)) throw new Error("A backup section named an unsafe file.");
      let aberto = false;
      try {
        for await (const parte of ficheiro.ler()) {
          if (!aberto) yield json({ seccao: id, nome: ficheiro.nome });
          aberto = true;
          for (let i = 0; i < parte.length; i += BLOCO) {
            yield comTamanho(parte.subarray(i, i + BLOCO));
          }
        }
      } catch (cause) {
        if (aberto || !naoExiste(cause)) throw cause;
        continue;
      }
      if (!aberto) yield json({ seccao: id, nome: ficheiro.nome });
      yield FIM;
    }
  }
  yield FIM;
}

/** Relative path of plain segments: no "..", drive, stream or reserved character. */
export const nomeSeguro = (nome: string): boolean =>
  nome.length > 0 &&
  nome.length <= 400 &&
  nome
    .split("/")
    .every(
      (parte) =>
        /^[^<>:"|?*\\\p{Cc}]+$/u.test(parte) && !/^\.+$/.test(parte) && !/[. ]$/.test(parte),
    );

/** Writes the whole copy to `destino` (a temporary name) and syncs it to disk. */
export const escreverCopia = async (input: {
  readonly destino: string;
  readonly cabecalho: CabecalhoDaCopia;
  readonly chave: Uint8Array;
  readonly manifesto: ManifestoDaCopia;
  readonly seccoes: ReadonlyArray<{ readonly id: string; readonly exportada: SeccaoExportada }>;
}): Promise<void> => {
  const linha = Buffer.from(`${JSON.stringify(input.cabecalho)}\n`, "utf8");
  const chave = chaveDoFicheiro(input.chave, linha);
  const cifrar = async function* (fonte: AsyncIterable<Uint8Array>) {
    yield linha;
    let indice = 0;
    for await (const { bloco, ultimo } of emBlocos(fonte, BLOCO)) {
      const cifra = NodeCrypto.createCipheriv("aes-256-gcm", chave, nonceDe(indice++, ultimo));
      yield Buffer.concat([cifra.update(bloco), cifra.final(), cifra.getAuthTag()]);
    }
  };
  await NodeStreamPromises.pipeline(
    NodeStream.Readable.from(conteudo(input.manifesto, input.seccoes)),
    NodeZlib.createGzip({ level: 4 }),
    cifrar,
    NodeFS.createWriteStream(input.destino, { flags: "wx", mode: 0o600, flush: true }),
  );
};

export interface CopiaAberta {
  readonly cabecalho: CabecalhoDaCopia;
  readonly linha: Uint8Array;
}

/** Only the clear header. */
export const lerCabecalho = async (ficheiro: string): Promise<CopiaAberta> => {
  const aberto = await NodeFSP.open(ficheiro, "r");
  try {
    const { buffer, bytesRead } = await aberto.read(
      Buffer.alloc(MAX_CABECALHO),
      0,
      MAX_CABECALHO,
      0,
    );
    const fim = buffer.subarray(0, bytesRead).indexOf(10);
    if (fim === -1) throw estragada();
    const linha = buffer.subarray(0, fim + 1);
    const texto = linha.toString("utf8");
    let versao: number;
    try {
      versao = decodeFormato(texto).versao;
    } catch {
      throw estragada();
    }
    if (versao !== 1) {
      throw new ErroDeCopia("versao", "The backup was made by a newer version of the app.");
    }
    try {
      return { cabecalho: decodeCabecalho(texto), linha };
    } catch {
      throw estragada();
    }
  } finally {
    await aberto.close();
  }
};

/** Reads exact amounts from a stream of parts. */
const leitor = (fonte: AsyncIterable<Uint8Array>) => {
  const iterador = fonte[Symbol.asyncIterator]();
  let resto = Buffer.alloc(0);
  const ler = async (quantos: number): Promise<Buffer> => {
    const partes = [resto];
    let total = resto.length;
    while (total < quantos) {
      const { done, value } = await iterador.next();
      if (done === true) throw estragada();
      partes.push(Buffer.from(value));
      total += value.length;
    }
    const junto = partes.length === 1 ? resto : Buffer.concat(partes);
    resto = junto.subarray(quantos);
    return junto.subarray(0, quantos);
  };
  return {
    bloco: async (maximo: number) => {
      const tamanho = (await ler(4)).readUInt32BE();
      if (tamanho > maximo) throw estragada();
      return tamanho === 0 ? null : ler(tamanho);
    },
    /** Runs to the end, so the last block's mark is checked too. */
    acabar: async () => {
      if (resto.length > 0 || (await iterador.next()).done !== true) throw estragada();
    },
    largar: () => iterador.return?.(),
  };
};

/**
 * Reads the whole copy. Every block is checked before its content is used, and success means the
 * file is complete. `extrairPara` null only checks. Sections in `emMemoria` never touch the disk.
 * A small file may hold a lot once open, so memory has one limit for the whole copy and the disk is
 * checked while it fills.
 */
export const lerCopia = async (input: {
  readonly ficheiro: string;
  readonly aberta: CopiaAberta;
  readonly chave: Uint8Array;
  readonly extrairPara: string | null;
  readonly emMemoria: ReadonlySet<string>;
  /** Tests: a disk of another size. */
  readonly exigirEspaco?: ExigirEspaco;
}): Promise<{
  readonly manifesto: ManifestoDaCopia;
  readonly memoria: ReadonlyMap<string, ReadonlyMap<string, Uint8Array>>;
}> => {
  const chave = chaveDoFicheiro(input.chave, input.aberta.linha);
  const decifrar = async function* (fonte: AsyncIterable<Uint8Array>) {
    let indice = 0;
    for await (const { bloco, ultimo } of emBlocos(fonte, BLOCO + TAG)) {
      if (bloco.length < TAG) throw estragada();
      const decifra = NodeCrypto.createDecipheriv("aes-256-gcm", chave, nonceDe(indice++, ultimo));
      decifra.setAuthTag(bloco.subarray(-TAG));
      const claro = decifra.update(bloco.subarray(0, -TAG));
      try {
        decifra.final();
      } catch {
        throw estragada();
      }
      yield claro;
    }
  };
  const gunzip = NodeZlib.createGunzip();
  const encher = NodeStreamPromises.pipeline(
    NodeFS.createReadStream(input.ficheiro, { start: input.aberta.linha.length }),
    decifrar,
    gunzip,
  );
  // The reader below sees the same failure; this only keeps it from being unhandled.
  const falha = encher.then(
    () => undefined,
    (cause: unknown) => cause,
  );
  const memoria = new Map<string, Map<string, Uint8Array>>();
  let naMemoria = 0;
  const guardarNaMemoria = (bytes: number) => {
    naMemoria += bytes;
    if (naMemoria > MAX_EM_MEMORIA) throw estragada();
  };
  let porEscrever = 0;
  const contarNoDisco = async (pasta: string, bytes: number) => {
    porEscrever -= bytes;
    if (porEscrever >= 0) return;
    porEscrever = PASSO_DO_ESPACO;
    await (input.exigirEspaco ?? exigirEspaco)(pasta, bytes + PASSO_DO_ESPACO);
  };
  const dados = leitor(gunzip);
  try {
    const primeiro = await dados.bloco(MAX_JSON);
    if (primeiro === null) throw estragada();
    const manifesto = decodeManifesto(primeiro.toString("utf8"));
    const conhecidas = new Set(manifesto.seccoes.map(({ id }) => id));
    for (;;) {
      const cabeca = await dados.bloco(MAX_JSON);
      if (cabeca === null) break;
      const { seccao, nome } = decodeEntrada(cabeca.toString("utf8"));
      if (!conhecidas.has(seccao) || !/^[a-z][a-z0-9-]{0,39}$/.test(seccao) || !nomeSeguro(nome)) {
        throw estragada();
      }
      const partes: Array<Uint8Array> | null = input.emMemoria.has(seccao) ? [] : null;
      const saida =
        partes === null && input.extrairPara !== null
          ? await abrirSaida(NodePath.join(input.extrairPara, seccao, ...nome.split("/")))
          : null;
      try {
        if (partes !== null) guardarNaMemoria(POR_FICHEIRO);
        if (saida !== null) await contarNoDisco(input.extrairPara!, POR_FICHEIRO);
        for (;;) {
          const bloco = await dados.bloco(BLOCO);
          if (bloco === null) break;
          if (saida !== null) {
            await contarNoDisco(input.extrairPara!, bloco.length);
            await saida.write(bloco);
          }
          if (partes === null) continue;
          guardarNaMemoria(bloco.length);
          partes.push(Buffer.from(bloco));
        }
        await saida?.sync();
      } finally {
        await saida?.close();
      }
      if (partes !== null) {
        const daSeccao = memoria.get(seccao) ?? new Map<string, Uint8Array>();
        daSeccao.set(nome, new Uint8Array(Buffer.concat(partes)));
        memoria.set(seccao, daSeccao);
      }
    }
    await dados.acabar();
    const erro = await falha;
    if (erro !== undefined) throw erro;
    return { manifesto, memoria };
  } catch (cause) {
    gunzip.destroy();
    const origem = await falha;
    if (cause instanceof ErroDeCopia) throw cause;
    if (origem instanceof ErroDeCopia) throw origem;
    // Disk errors keep their name; anything else came from reading damaged content.
    const doDisco = [cause, origem].find((erro) => erro instanceof Error && "syscall" in erro);
    if (doDisco !== undefined) throw doDisco;
    throw estragada();
  }
};

const abrirSaida = async (caminho: string) => {
  await NodeFSP.mkdir(NodePath.dirname(caminho), { recursive: true, mode: 0o700 });
  // "wx": a copy that names a file twice is refused.
  return NodeFSP.open(caminho, "wx", 0o600);
};

/** A file from disk as a section's file. */
export const ficheiroDoDisco = (nome: string, caminho: string): FicheiroDaCopia => ({
  nome,
  ler: async function* () {
    const fluxo = NodeFS.createReadStream(caminho, { highWaterMark: BLOCO });
    await new Promise((aberto, falhou) => fluxo.once("open", aberto).once("error", falhou));
    yield* fluxo as AsyncIterable<Uint8Array>;
  },
});

export const ficheiroDaMemoria = (nome: string, bytes: Uint8Array): FicheiroDaCopia => ({
  nome,
  ler: async function* () {
    yield bytes;
  },
});
