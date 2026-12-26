// oxlint-disable effecttsgo/node-builtin-import -- A worker over node:sqlite and plain file moves before the server's runtime exists.
// Joca Studio — a secção «conversas» da cópia: a base de dados do servidor (projetos, conversas e
// tarefas) e os anexos. As sessões, ligações e autorizações desta máquina ficam de fora.
//
// A base está aberta enquanto o servidor corre, por isso repor não lhe toca: a troca faz-se no arranque
// seguinte, antes de a abrir (`arranque.ts`).
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeWorkerThreads from "node:worker_threads";

import * as Effect from "effect/Effect";

import { checkDatabaseFile } from "../../persistence/Migrations.ts";
import { rawAsset } from "../../rawAsset.ts";
import { ficheiroDoDisco } from "./formato.ts";
import { ErroDeCopia, type FicheiroDaCopia, type SeccaoDeCopia } from "./seccoes.ts";

export const BASE = "conversas.sqlite";
export const ANEXOS = "anexos";
/** The chats whose waiting messages the restore held, to send once everything is on again. */
export const FILAS_RETIDAS = "em-espera.json";

export interface PastasDasConversas {
  readonly dbPath: string;
  readonly attachmentsDir: string;
  /** `<stateDir>/joca-copias`: same disk as the database, so a move is one rename. */
  readonly pasta: string;
}

export const correrWorker = (dados: Record<string, unknown>) =>
  new Promise<void>((resolve, reject) => {
    const worker = new NodeWorkerThreads.Worker(rawAsset("joca/copias/conversas.raw.cjs"), {
      eval: true,
      workerData: dados,
    });
    worker.once("error", reject);
    worker.once("exit", (codigo) =>
      codigo === 0 ? resolve() : reject(new Error(`The database worker exited with ${codigo}.`)),
    );
  });

export const existe = (caminho: string) =>
  NodeFSP.stat(caminho).then(
    () => true,
    (cause: NodeJS.ErrnoException) => {
      // Under a file, where a folder should be, there is nothing either.
      if (cause.code === "ENOENT" || cause.code === "ENOTDIR") return false;
      throw cause;
    },
  );

const contarConversas = async (ficheiro: string): Promise<number> => {
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(ficheiro, { readOnly: true });
  try {
    const linha = db
      .prepare(
        "SELECT COUNT(*) AS n FROM orchestration_v2_projection_threads WHERE deleted_at IS NULL",
      )
      .get();
    return Number(linha?.n ?? 0);
  } finally {
    db.close();
  }
};

async function* listarCaminhos(pasta: string): AsyncGenerator<string> {
  for await (const ficheiro of listar(pasta, ANEXOS)) {
    yield NodePath.join(pasta, ...ficheiro.nome.split("/").slice(1));
  }
}

async function* listar(pasta: string, prefixo: string): AsyncGenerator<FicheiroDaCopia> {
  const entradas = await NodeFSP.readdir(pasta, { withFileTypes: true }).catch(
    (cause: NodeJS.ErrnoException) => {
      if (cause.code === "ENOENT") return [];
      throw cause;
    },
  );
  for (const entrada of entradas) {
    const caminho = NodePath.join(pasta, entrada.name);
    if (entrada.isDirectory()) yield* listar(caminho, `${prefixo}/${entrada.name}`);
    else if (entrada.isFile()) yield ficheiroDoDisco(`${prefixo}/${entrada.name}`, caminho);
  }
}

export const seccaoDasConversas = (pastas: PastasDasConversas): SeccaoDeCopia => ({
  id: "conversas",
  versao: 1,
  soEmMemoria: false,
  medir: async () => {
    const tamanho = (caminho: string) =>
      NodeFSP.stat(caminho).then(
        ({ size }) => size,
        () => 0,
      );
    let bytes = (await tamanho(pastas.dbPath)) + (await tamanho(`${pastas.dbPath}-wal`));
    for await (const nome of listarCaminhos(pastas.attachmentsDir)) bytes += await tamanho(nome);
    return { itens: await contarConversas(pastas.dbPath), bytes };
  },
  exportar: async (temporaria) => {
    const origem = await NodeFSP.realpath(pastas.dbPath);
    const { size } = await NodeFSP.stat(origem);
    const disco = await NodeFSP.statfs(temporaria);
    if (disco.bavail * disco.bsize < size * 1.2) {
      throw new ErroDeCopia("espaco", "Not enough free disk space to copy the conversations.");
    }
    const destino = NodePath.join(temporaria, BASE);
    await correrWorker({ acao: "exportar", origem, destino });
    return {
      itens: await contarConversas(destino),
      ficheiros: (async function* () {
        yield ficheiroDoDisco(BASE, destino);
        yield* listar(pastas.attachmentsDir, ANEXOS);
      })(),
    };
  },
  verificar: async ({ versao, pasta }) => {
    if (versao !== 1) {
      throw new ErroDeCopia("versao", "The conversations come from a newer version of the app.");
    }
    const base = NodePath.join(pasta, BASE);
    if (!(await existe(base))) {
      throw new ErroDeCopia("estragada", "The backup has no conversations database.");
    }
    await correrWorker({ acao: "verificar", ficheiro: base }).catch(() => {
      throw new ErroDeCopia("estragada", "The conversations database in the backup is damaged.");
    });
    // Refuses a history this build does not know, before it can replace the one in use.
    await Effect.runPromise(checkDatabaseFile(base)).catch(() => {
      throw new ErroDeCopia("versao", "The conversations come from a newer version of the app.");
    });
    return {
      substitui: (await existe(pastas.dbPath)) && (await contarConversas(pastas.dbPath)) > 0,
      preparar: (destino) => NodeFSP.rename(pasta, destino),
    };
  },
});

export const juntarAnexos = async (de: string, para: string): Promise<void> => {
  if (!(await existe(de))) return;
  await NodeFSP.mkdir(para, { recursive: true });
  for (const entrada of await NodeFSP.readdir(de, { withFileTypes: true })) {
    const origem = NodePath.join(de, entrada.name);
    const destino = NodePath.join(para, entrada.name);
    if (entrada.isDirectory()) await juntarAnexos(origem, destino);
    // Attachment names are unique ids: one already here is the same file.
    else if (!(await existe(destino))) await NodeFSP.rename(origem, destino);
  }
};
