// oxlint-disable effecttsgo/node-builtin-import -- Walks and moves real folders, also before the server's runtime exists.
// Joca Studio — a secção «assistentes» da cópia: o que os assistentes têm em ficheiros e não na base
// de dados (que vai na secção «conversas»): as secretárias (instruções, memória, imagem, skills), a
// memória partilhada, as skills da app e as regras de ação.
//
// Cada ficheiro vai como `f/<n>` e `indice.json` diz onde volta, porque um nome do disco pode não caber
// no formato da cópia. A troca faz-se no arranque seguinte (`arranque.ts`), com o que cá estava guardado em
// `antes-da-reposicao/`.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import * as Schema from "effect/Schema";

import { ficheiroDaMemoria, ficheiroDoDisco } from "./formato.ts";
import { ErroDeCopia, type FicheiroDaCopia, type SeccaoDeCopia } from "./seccoes.ts";
import { correrWorker, existe } from "./conversas.ts";

const INDICE = "indice.json";
const FICHEIROS = "f";
/** Read after the start, to move the paths of projects and chats to this data folder. */
export const MUDAR_CAMINHOS = "mudar-caminhos.json";

export interface PastasDosAssistentes {
  /** The data folder. */
  readonly baseDir: string;
  /** `<baseDir>/userdata` (or `dev`). */
  readonly stateDir: string;
  readonly dbPath: string;
  /** `<stateDir>/joca-copias`. */
  readonly pasta: string;
  readonly plataforma: NodeJS.Platform;
}

/** Where a file goes back to: under the data folder, or under the state folder. */
const Raiz = Schema.Literals(["dados", "estado"]);
type Raiz = typeof Raiz.Type;

const Indice = Schema.Struct({
  versao: Schema.Literal(1),
  /** The data folder the copy came from. */
  origem: Schema.String,
  /** Each assistant's folder: what the database says, and where it goes under the data folder. */
  secretarias: Schema.Array(Schema.Struct({ de: Schema.String, para: Schema.String })),
  ficheiros: Schema.Array(Schema.Struct({ n: Schema.Number, raiz: Raiz, caminho: Schema.String })),
  /** Folders with nothing inside, so they come back too. */
  vazias: Schema.Array(Schema.String),
});
type Indice = typeof Indice.Type;
const IndiceJson = Schema.fromJsonString(Indice);
const decodeIndice = Schema.decodeUnknownSync(IndiceJson);
const encodeIndice = Schema.encodeSync(IndiceJson);

export const MudancaDeCaminhos = Schema.Struct({
  /** One for each restore: the commands that move the paths are named after it. */
  id: Schema.String,
  origem: Schema.String,
  secretarias: Schema.Array(Schema.Struct({ de: Schema.String, para: Schema.String })),
});
const MudancaJson = Schema.fromJsonString(MudancaDeCaminhos);
export const decodeMudanca = Schema.decodeUnknownSync(MudancaJson);
const encodeMudanca = Schema.encodeSync(MudancaJson);

/** `\` and `/` count the same: the copy may come from another system. */
const comBarras = (caminho: string) => caminho.replaceAll("\\", "/").replace(/\/+$/, "");

/** The part of `caminho` under `pasta`, with "/"; null when it is not inside. */
export const relativoA = (pasta: string, caminho: string): string | null => {
  const de = comBarras(pasta);
  const para = comBarras(caminho);
  // Windows paths do not tell capitals apart.
  const igual = /^[a-z]:|^\/\//i.test(de)
    ? (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
    : (a: string, b: string) => a === b;
  return para.length > de.length + 1 && igual(para.slice(0, de.length + 1), `${de}/`)
    ? para.slice(de.length + 1)
    : null;
};

interface Achado {
  readonly raiz: Raiz;
  readonly caminho: string;
  readonly noDisco: string;
  readonly tamanho: number;
}

interface Inventario {
  readonly ficheiros: ReadonlyArray<Achado>;
  readonly vazias: ReadonlyArray<string>;
  readonly secretarias: Indice["secretarias"];
  readonly assistentes: number;
  /** Shortcuts: they could lead anywhere, so they stay. */
  readonly atalhos: number;
}

/** Skills waiting to be approved are downloads; deleted assistants' folders the person let go. */
const FORA: ReadonlySet<string> = new Set(["assistentes/.apagados", "skills/.espera"]);
/** Under the data folder. */
export const PASTAS_DOS_DADOS = ["assistentes", "joca", "memoria", "skills"];
/** The app writes these by itself, also in a new install: replacing one asks nobody. */
const DA_APP: ReadonlySet<string> = new Set(["joca/rotinas/semeadas.json"]);

const lerAssistentes = async (dbPath: string) => {
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    return db
      .prepare(
        "SELECT assistant_id AS id, workspace_root AS pasta, state FROM assistants ORDER BY created_at, assistant_id",
      )
      .all()
      .map((linha) => ({
        id: String(linha.id),
        pasta: String(linha.pasta),
        estado: String(linha.state),
      }));
  } finally {
    db.close();
  }
};

const inventariar = async (pastas: PastasDosAssistentes): Promise<Inventario> => {
  const ficheiros: Array<Achado> = [];
  const vazias: Array<string> = [];
  let atalhos = 0;
  const andar = async (raiz: Raiz, noDisco: string, caminho: string): Promise<void> => {
    if (FORA.has(caminho)) return;
    const info = await NodeFSP.lstat(noDisco).catch((cause: NodeJS.ErrnoException) => {
      if (cause.code === "ENOENT") return null;
      throw cause;
    });
    if (info === null) return;
    if (info.isSymbolicLink()) atalhos += 1;
    else if (info.isFile()) ficheiros.push({ raiz, caminho, noDisco, tamanho: info.size });
    else if (info.isDirectory()) {
      const nomes = await NodeFSP.readdir(noDisco);
      if (nomes.length === 0) vazias.push(caminho);
      for (const nome of nomes.sort()) {
        await andar(raiz, NodePath.join(noDisco, nome), `${caminho}/${nome}`);
      }
    }
  };
  for (const nome of PASTAS_DOS_DADOS) {
    await andar("dados", NodePath.join(pastas.baseDir, nome), nome);
  }
  const linhas = await lerAssistentes(pastas.dbPath);
  const secretarias: Array<Indice["secretarias"][number]> = [];
  for (const { id, pasta } of linhas) {
    const dentro = relativoA(pastas.baseDir, pasta);
    const para =
      dentro !== null && PASTAS_DOS_DADOS.includes(dentro.split("/")[0]!)
        ? dentro
        : `assistentes/${id}`;
    secretarias.push({ de: pasta, para });
    // A folder kept somewhere else comes in under the data folder of the machine that restores.
    if (para !== dentro) await andar("dados", pasta, para);
  }
  await andar(
    "estado",
    NodePath.join(pastas.stateDir, "joca-reg", "regras.json"),
    "joca-reg/regras.json",
  );
  return {
    ficheiros,
    vazias,
    secretarias,
    assistentes: linhas.filter((linha) => linha.estado === "ready").length,
    atalhos,
  };
};

const estragada = () => new ErroDeCopia("estragada", "The assistants in the backup do not read.");

/** Names Windows keeps for devices, with or without an ending. */
const DO_WINDOWS = /^(?:con|prn|aux|nul|com\d|lpt\d)(?=\.|$)/iu;

/**
 * Only the folders this section writes, and only plain names: a copy never reaches settings or keys.
 * On Windows what it refuses is escaped, `\` included, so the file still comes back and a name never
 * leads out of the folder it is joined to.
 */
const partesSeguras = (
  plataforma: NodeJS.Platform,
  raiz: Raiz,
  caminho: string,
): ReadonlyArray<string> => {
  const partes = caminho.split("/");
  const permitido =
    raiz === "estado" ? caminho === "joca-reg/regras.json" : PASTAS_DOS_DADOS.includes(partes[0]!);
  if (!permitido) throw estragada();
  return nomesSeguros(plataforma, partes);
};

/** Plain names only, escaped where the system refuses them: the joined path stays in its folder. */
export const nomesSeguros = (
  plataforma: NodeJS.Platform,
  partes: ReadonlyArray<string>,
): ReadonlyArray<string> => {
  if (partes.some((p) => p === "" || p === "." || p === ".." || p.includes("\0"))) {
    throw estragada();
  }
  if (plataforma !== "win32") return partes;
  const escapar = (c: string) => `%${c.charCodeAt(0).toString(16).padStart(2, "0")}`;
  return partes.map((parte) =>
    parte
      .replace(/[<>:"|?*\\\p{Cc}]|[. ]$/gu, escapar)
      .replace(DO_WINDOWS, (nome) => `${escapar(nome[0]!)}${nome.slice(1)}`),
  );
};

export const destinoDe = (pastas: PastasDosAssistentes, raiz: Raiz, caminho: string): string =>
  NodePath.join(
    raiz === "estado" ? pastas.stateDir : pastas.baseDir,
    ...partesSeguras(pastas.plataforma, raiz, caminho),
  );

export const mesmoConteudo = async (a: string, b: string): Promise<boolean> => {
  const [x, y] = await Promise.all([NodeFSP.stat(a), NodeFSP.stat(b)]);
  if (x.size !== y.size || !y.isFile()) return false;
  await using um = await NodeFSP.open(a, "r");
  await using outro = await NodeFSP.open(b, "r");
  const [p, q] = [Buffer.alloc(64 * 1024), Buffer.alloc(64 * 1024)];
  for (let posicao = 0; posicao < x.size;) {
    const [{ bytesRead }, outros] = await Promise.all([
      um.read(p, 0, p.length, posicao),
      outro.read(q, 0, q.length, posicao),
    ]);
    if (bytesRead === 0 || bytesRead !== outros.bytesRead) return false;
    if (!p.subarray(0, bytesRead).equals(q.subarray(0, bytesRead))) return false;
    posicao += bytesRead;
  }
  return true;
};

export const lerIndice = async (pasta: string): Promise<Indice> => {
  try {
    return decodeIndice(await NodeFSP.readFile(NodePath.join(pasta, INDICE), "utf8"));
  } catch {
    throw estragada();
  }
};

export const seccaoDosAssistentes = (pastas: PastasDosAssistentes): SeccaoDeCopia => ({
  id: "assistentes",
  versao: 1,
  soEmMemoria: false,
  medir: async () => {
    const { assistentes, atalhos, ficheiros } = await inventariar(pastas);
    const bytes = ficheiros.reduce((soma, f) => soma + f.tamanho, 0);
    return { itens: assistentes, bytes, atalhos };
  },
  exportar: async () => {
    const inventario = await inventariar(pastas);
    return {
      itens: inventario.assistentes,
      ficheiros: (async function* (): AsyncGenerator<FicheiroDaCopia> {
        const guardados: Array<Indice["ficheiros"][number]> = [];
        for (const [n, { raiz, caminho, noDisco }] of inventario.ficheiros.entries()) {
          const ficheiro = ficheiroDoDisco(`${FICHEIROS}/${n}`, noDisco);
          let lido = false;
          yield {
            nome: ficheiro.nome,
            ler: async function* () {
              yield* ficheiro.ler();
              lido = true;
            },
          };
          // One deleted since it was listed is not promised.
          if (lido) guardados.push({ n, raiz, caminho });
        }
        const indice = encodeIndice({
          versao: 1,
          origem: pastas.baseDir,
          secretarias: inventario.secretarias,
          ficheiros: guardados,
          vazias: inventario.vazias,
        });
        yield ficheiroDaMemoria(INDICE, Buffer.from(indice, "utf8"));
      })(),
    };
  },
  verificar: async ({ versao, pasta }) => {
    if (versao !== 1) {
      throw new ErroDeCopia("versao", "The assistants come from a newer version of the app.");
    }
    const indice = await lerIndice(pasta);
    let substitui = false;
    for (const { n, raiz, caminho } of indice.ficheiros) {
      const destino = destinoDe(pastas, raiz, caminho);
      const vem = NodePath.join(pasta, FICHEIROS, String(n));
      if (!(await existe(vem))) throw estragada();
      if (!substitui && !DA_APP.has(caminho) && (await existe(destino))) {
        substitui = !(await mesmoConteudo(vem, destino));
      }
    }
    for (const caminho of indice.vazias) destinoDe(pastas, "dados", caminho);
    for (const { para } of indice.secretarias) destinoDe(pastas, "dados", para);
    return {
      substitui,
      preparar: async (destino) => {
        await NodeFSP.rename(pasta, destino);
        const avisos = indice.ficheiros.find(({ caminho }) => caminho === AVISOS);
        if (avisos !== undefined) {
          await marcarAvisosDaCopia(NodePath.join(destino, FICHEIROS, String(avisos.n)));
        }
      },
    };
  },
});

const AVISOS = "joca/avisos/avisos.json";
const AvisosJson = Schema.fromJsonString(
  Schema.Struct({
    versao: Schema.Number,
    avisos: Schema.Array(Schema.Record(Schema.String, Schema.Unknown)),
    pedidos: Schema.optional(Schema.Array(Schema.String)),
  }),
);
const decodeAvisos = Schema.decodeUnknownSync(AvisosJson);
const encodeAvisos = Schema.encodeSync(AvisosJson);

/**
 * Marks what the notices file of a copy brings, before it goes in (`fromCopy`). A mark and not the
 * date: the two computers' clocks differ. One that cannot be read goes in as it is.
 */
const marcarAvisosDaCopia = async (ficheiro: string) => {
  let marcados: string;
  try {
    const { avisos, ...resto } = decodeAvisos(await NodeFSP.readFile(ficheiro, "utf8"));
    marcados = encodeAvisos({
      ...resto,
      avisos: avisos.map((aviso) => ({ ...aviso, fromCopy: true })),
    });
  } catch {
    return;
  }
  const parcial = `${ficheiro}.parcial`;
  await NodeFSP.writeFile(parcial, marcados, { flush: true });
  await NodeFSP.rename(parcial, ficheiro);
};

/** One file or folder that goes in, where it goes, and where what is there now is kept. */
export interface Troca {
  readonly vem: string;
  readonly destino: string;
  readonly guardado: string;
}

/** What `preparada`, the folder left by `preparar`, puts in, keeping what is here in `guardados`. */
export const trocasDosAssistentes = async (
  pastas: PastasDosAssistentes,
  preparada: string,
  guardados: string,
) => {
  const indice = await lerIndice(preparada);
  return {
    trocas: indice.ficheiros.map(({ n, raiz, caminho }): Troca => ({
      vem: NodePath.join(preparada, FICHEIROS, String(n)),
      destino: destinoDe(pastas, raiz, caminho),
      guardado: NodePath.join(guardados, raiz, ...partesSeguras(pastas.plataforma, raiz, caminho)),
    })),
    vazias: indice.vazias.map((caminho) => destinoDe(pastas, "dados", caminho)),
  };
};

/**
 * Where the assistants' folders are on this machine: at once in the prepared database, where it is a
 * plain table, and written in `mudanca` for projects and chats, which change by command after the start.
 */
export const prepararCaminhos = async (
  pastas: PastasDosAssistentes,
  input: {
    readonly id: string;
    readonly preparada: string;
    readonly base: string;
    readonly mudanca: string;
  },
) => {
  const { origem, secretarias } = await lerIndice(input.preparada);
  const daqui = secretarias.map(({ de, para }) => ({ de, para: destinoDe(pastas, "dados", para) }));
  await NodeFSP.writeFile(
    input.mudanca,
    encodeMudanca({ id: input.id, origem, secretarias: daqui }),
    { flush: true },
  );
  await correrWorker({ acao: "secretarias", ficheiro: input.base, secretarias: daqui });
};
