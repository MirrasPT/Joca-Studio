// oxlint-disable effecttsgo/node-builtin-import -- cópia de ficheiros e worker do sqlite fora de qualquer fibra.
// oxlint-disable effecttsgo/global-date -- a hora local das linhas do registo.tsv, como o ajudante do Mac.
// Joca Studio — ATUALIZAR: no Windows e no Linux, antes de instalar, copia os dados para
// `<casa>/.joca-studio-copias/<AAAA-MM-DD_HHMMSS>_v<instalada>/` (como o ajudante do Mac): `userdata/`
// (o stateDir do Studio, obrigatório), `electron/` (o userData do Chromium, ficheiros bloqueados saltam-se)
// e as `PASTAS_DA_CASA`, que vivem ao lado do stateDir.
// O `copia-ok.json` escreve-se por último; só as cópias com ele contam para guardar as 3 mais recentes.
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeTimersPromises from "node:timers/promises";
import * as NodeWorkerThreads from "node:worker_threads";

import * as Schema from "effect/Schema";

import { registarAtualizacao } from "./registo.ts";

export const MANTER_COPIAS = 3;
export const PRAZO_COPIA_MS = 10 * 60_000;

const NOME_COPIA = /^\d{4}-\d{2}-\d{2}_\d{6}_v\d+\.\d+\.\d+$/;
const MARCADOR = "copia-ok.json";
/** Rotinas, memória, skills e assistentes. As mesmas em `ajudanteMac.ts` e no `atualizar-mac.sh`. */
const PASTAS_DA_CASA = ["joca", "memoria", "skills", "assistentes"] as const;
const PASTAS_FORA_DADOS = new Set(["logs", "speech"]);
const PASTAS_FORA_ELECTRON = new Set(["Cache", "Code Cache", "GPUCache"]);
const SQLITE_TEMPORARIO = /\.sqlite-(wal|shm|journal)$/;
const TRANCADO = new Set(["EACCES", "EBUSY", "EPERM"]);
const BLOQUEADO = new Set([...TRANCADO, "ENOENT"]);
/** Quanto se espera, a cada nova tentativa, por um ficheiro da casa que outro programa tem aberto. */
const ESPERAS_TRANCADO_MS = [250, 500, 1000, 2000];
// O trinco de dono do servidor (`serverOwnership.ts`): vazio e trancado enquanto o servidor corre.
const SQLITE_TRINCO = "server-owner.sqlite";

/** As cópias a apagar para ficarem `manter` (mínimo 1): nunca a mais recente, só nomes de cópia. */
export function copiasAApagar(nomes: ReadonlyArray<string>, manter: number): string[] {
  const copias = nomes.filter((nome) => NOME_COPIA.test(nome)).sort();
  const ficam = Math.max(1, Math.floor(manter) || 1);
  return copias.slice(0, Math.max(0, copias.length - ficam));
}

const doisDigitos = (n: number) => String(n).padStart(2, "0");
const nomeDaCopia = (agora: Date, versao: string) =>
  `${agora.getFullYear()}-${doisDigitos(agora.getMonth() + 1)}-${doisDigitos(agora.getDate())}_` +
  `${doisDigitos(agora.getHours())}${doisDigitos(agora.getMinutes())}${doisDigitos(agora.getSeconds())}` +
  `_v${versao.replace(/[^\w.-]/g, "_")}`;

const razao = (erro: unknown) =>
  (erro instanceof Error ? erro.message : String(erro)).replace(/[\t\r\n]+/g, " ").slice(0, 300);

const codigo = (erro: unknown) =>
  typeof erro === "object" && erro !== null && "code" in erro ? String(erro.code) : "";

async function registarTsv(copias: string, linha: string): Promise<void> {
  const agora = new Date();
  const data =
    `${agora.getFullYear()}-${doisDigitos(agora.getMonth() + 1)}-${doisDigitos(agora.getDate())} ` +
    `${doisDigitos(agora.getHours())}:${doisDigitos(agora.getMinutes())}:${doisDigitos(agora.getSeconds())}`;
  await NodeFSP.appendFile(NodePath.join(copias, "registo.tsv"), `${data}\t${linha}\n`).catch(
    (erro: unknown) =>
      registarAtualizacao("aviso", "registo.tsv sem escrita", { razao: razao(erro) }),
  );
}

/** A cópia não se faz e a frase diz à pessoa o que resolver. */
export class CopiaRecusada extends Schema.TaggedError<CopiaRecusada>()("CopiaRecusada", {
  motivo: Schema.Literals(["aberto", "ilegivel", "ligacao"]),
  caminho: Schema.String,
  /** Para onde a ligação aponta. */
  destino: Schema.optional(Schema.String),
  cause: Schema.Defect(),
}) {
  override get message(): string {
    switch (this.motivo) {
      case "aberto":
        return `Another program has this file open: ${this.caminho}. Close it and try again.`;
      case "ilegivel":
        return `Cannot read ${this.caminho}. Check its permissions and try again.`;
      case "ligacao":
        return `The folder ${this.caminho} is a link to ${this.destino}, which is not available. Connect that disk and try again.`;
    }
  }
}

/** `EBUSY` é outro programa; `EACCES` e `EPERM` são falta de permissão. */
const motivoDe = (erro: unknown) => (codigo(erro) === "EBUSY" ? "aberto" : "ilegivel");

const listar = (pasta: string) => NodeFSP.readdir(pasta, { withFileTypes: true });

const apontaParaFicheiro = (ligacao: string) =>
  NodeFSP.stat(ligacao).then(
    (alvo) => alvo.isFile(),
    () => false,
  );

/** Percorre `origem` sem bloquear o processo principal; o que não é ficheiro nem pasta salta-se e regista-se. */
async function copiarPasta(
  origem: string,
  destino: string,
  ignorarPasta: ReadonlySet<string>,
  copiarFicheiro: (origem: string, destino: string) => Promise<void>,
  listarPasta: typeof listar,
  eLigacaoACopiar: (caminho: string) => Promise<boolean>,
): Promise<void> {
  await NodeFSP.mkdir(destino, { recursive: true });
  for (const entrada of await listarPasta(origem)) {
    const de = NodePath.join(origem, entrada.name);
    const para = NodePath.join(destino, entrada.name);
    if (entrada.isDirectory()) {
      if (!ignorarPasta.has(entrada.name)) {
        await copiarPasta(de, para, ignorarPasta, copiarFicheiro, listarPasta, eLigacaoACopiar);
      }
    } else if (entrada.isFile() || (entrada.isSymbolicLink() && (await eLigacaoACopiar(de)))) {
      await copiarFicheiro(de, para);
    } else {
      registarAtualizacao("aviso", "cópia: saltado (não é ficheiro nem pasta)", { caminho: de });
    }
  }
}

/**
 * As pastas da casa que há para copiar. Uma ligação que não se segue recusa: a cópia dava-se por boa
 * sem o que está do outro lado. A pergunta é a mesma nos três sistemas.
 */
export async function verificarPastasDaCasa(casa: string) {
  const pastas: Array<{ nome: string; pasta: string; ligacao: boolean }> = [];
  for (const nome of PASTAS_DA_CASA) {
    const pasta = NodePath.join(casa, nome);
    // `lstat` e não `existsSync`: uma ligação para um disco desligado existe e tem dados do outro lado.
    const propria = await NodeFSP.lstat(pasta).catch((erro: unknown) => {
      if (codigo(erro) === "ENOENT") return null;
      throw erro;
    });
    if (propria === null) continue;
    const ligacao = propria.isSymbolicLink();
    if (ligacao) {
      const destino = await NodeFSP.readlink(pasta);
      await NodeFSP.stat(pasta).catch((erro: unknown) => {
        throw new CopiaRecusada({
          motivo: TRANCADO.has(codigo(erro)) ? motivoDe(erro) : "ligacao",
          caminho: pasta,
          destino,
          cause: erro,
        });
      });
    }
    pastas.push({ nome, pasta, ligacao });
  }
  return pastas;
}

export interface DependenciasDaCopia {
  readonly dados: string;
  /** A pasta de dados inteira, por cima de `dados`. */
  readonly casa: string;
  readonly electronDados: string;
  readonly copias: string;
  readonly versaoDe: string;
  readonly agora: Date;
  readonly copiarSqlite: (origem: string, destino: string) => Promise<void>;
  /** A pausa entre tentativas num ficheiro aberto; os testes trocam-na para não esperarem. */
  readonly esperar?: (ms: number) => Promise<unknown>;
}

export async function copiarDadosAntesDeInstalar(dep: DependenciasDaCopia): Promise<string> {
  await NodeFSP.mkdir(dep.copias, { recursive: true });
  const destino = NodePath.join(dep.copias, nomeDaCopia(dep.agora, dep.versaoDe));
  registarAtualizacao("info", "cópia dos dados: início", { destino });
  // Sem `recursive`: uma pasta que já existe nunca é a desta cópia, e a limpeza abaixo não lhe toca.
  // Só o dono entra: a cópia leva os segredos e o Linux cria as pastas legíveis para todos.
  await NodeFSP.mkdir(destino, { mode: 0o700 });
  try {
    let saltados = 0;
    // A app ainda corre: o Chromium e os agentes trancam alguns ficheiros (ou apagam-nos a meio).
    const ouSaltar = async <A>(de: string, passo: Promise<A>, semEle: A): Promise<A> => {
      try {
        return await passo;
      } catch (erro) {
        if (!BLOQUEADO.has(codigo(erro))) throw erro;
        saltados += 1;
        registarAtualizacao("aviso", "cópia: caminho trancado saltado", {
          caminho: de,
          codigo: codigo(erro),
        });
        return semEle;
      }
    };
    const copiarOuSaltar = (de: string, para: string) =>
      ouSaltar(de, NodeFSP.copyFile(de, para), undefined);
    const listarOuSaltar: typeof listar = (pasta) => ouSaltar(pasta, listar(pasta), []);
    const raiz = NodePath.resolve(dep.dados);
    const agentes = NodePath.join(raiz, "providers") + NodePath.sep;
    await copiarPasta(
      dep.dados,
      NodePath.join(destino, "userdata"),
      PASTAS_FORA_DADOS,
      async (de, para) => {
        // Só as bases do Studio (na raiz) passam pelo sqlite: as subpastas copiam-se como
        // ficheiros, e as dos agentes (`providers/`) têm caminhos que o sqlite do Windows não
        // abre (> 260) e ficheiros que os agentes a correr trancam.
        const caminho = NodePath.resolve(de);
        if (caminho.startsWith(agentes)) return copiarOuSaltar(de, para);
        if (NodePath.dirname(caminho) !== raiz) return NodeFSP.copyFile(de, para);
        if (SQLITE_TEMPORARIO.test(de) || NodePath.basename(de) === SQLITE_TRINCO) return;
        if (de.endsWith(".sqlite")) await dep.copiarSqlite(de, para);
        else await NodeFSP.copyFile(de, para);
      },
      (pasta) =>
        NodePath.resolve(pasta).startsWith(agentes) ? listarOuSaltar(pasta) : listar(pasta),
      // Uma base ou definição guardada noutro disco por ligação também é dado: vai o conteúdo dela.
      async (ligacao) =>
        !NodePath.resolve(ligacao).startsWith(agentes) && (await apontaParaFicheiro(ligacao)),
    );
    // Nas pastas da casa a cópia não vale sem um ficheiro: espera por quem o tem aberto e, se não o
    // largar, recusa. Só o que desapareceu entretanto fica de fora.
    const insistir = async <A>(de: string, passo: () => Promise<A>, semEle: A): Promise<A> => {
      for (let tentativa = 0; ; tentativa += 1) {
        try {
          return await passo();
        } catch (erro) {
          if (codigo(erro) === "ENOENT") return ouSaltar(de, Promise.reject(erro), semEle);
          if (!TRANCADO.has(codigo(erro))) throw erro;
          const espera = ESPERAS_TRANCADO_MS[tentativa];
          if (espera === undefined) {
            throw new CopiaRecusada({ motivo: motivoDe(erro), caminho: de, cause: erro });
          }
          await (dep.esperar ?? NodeTimersPromises.setTimeout)(espera);
        }
      }
    };
    for (const { nome, pasta, ligacao } of await verificarPastasDaCasa(dep.casa)) {
      // A própria pasta pode ser uma ligação (a memória noutro disco): segue-se, só para ler. As
      // ligações que estiverem lá dentro não.
      if (ligacao) {
        registarAtualizacao("aviso", "cópia: a pasta é uma ligação, vai o que está do outro lado", {
          pasta: nome,
          destino: await NodeFSP.realpath(pasta),
        });
      }
      await copiarPasta(
        pasta,
        NodePath.join(destino, nome),
        new Set(),
        (de, para) => insistir(de, () => NodeFSP.copyFile(de, para), undefined),
        (aListar) => insistir(aListar, () => listar(aListar), []),
        async () => false,
      );
    }
    if (NodeFS.existsSync(dep.electronDados)) {
      await copiarPasta(
        dep.electronDados,
        NodePath.join(destino, "electron"),
        PASTAS_FORA_ELECTRON,
        copiarOuSaltar,
        listarOuSaltar,
        async () => false,
      );
    }
    await NodeFSP.writeFile(
      NodePath.join(destino, MARCADOR),
      JSON.stringify({ de: dep.versaoDe, data: dep.agora.toISOString() }),
    );
    registarAtualizacao("info", "cópia dos dados: feita", { destino, saltados });
  } catch (erro) {
    await NodeFSP.rm(destino, { recursive: true, force: true }).catch((erroAoApagar: unknown) =>
      registarAtualizacao("aviso", "cópia parcial por apagar", {
        destino,
        razao: razao(erroAoApagar),
      }),
    );
    registarAtualizacao("erro", "cópia dos dados: falhou", { razao: razao(erro) });
    await registarTsv(dep.copias, `falhou copia de=v${dep.versaoDe}: ${razao(erro)}`);
    throw erro;
  }
  await registarTsv(dep.copias, `copia de=v${dep.versaoDe} ${destino}`);
  await podar(dep.copias);
  return destino;
}

/** Poda só entre as cópias completas; uma falha aqui não desfaz a cópia nova. */
async function podar(copias: string): Promise<void> {
  try {
    const completas: string[] = [];
    for (const nome of await NodeFSP.readdir(copias)) {
      if (NodeFS.existsSync(NodePath.join(copias, nome, MARCADOR))) completas.push(nome);
    }
    for (const nome of copiasAApagar(completas, MANTER_COPIAS)) {
      await NodeFSP.rm(NodePath.join(copias, nome), { recursive: true, force: true });
      registarAtualizacao("info", "cópia antiga apagada", { nome });
    }
  } catch (erro) {
    registarAtualizacao("aviso", "poda das cópias falhou", { razao: razao(erro) });
  }
}

// Corre como script (`eval`): o bundle do processo principal não precisa de um ficheiro de worker.
// `VACUUM INTO` dá «a consistent snapshot of the original database» (sqlite.org/lang_vacuum.html,
// verificado 2026-12-01); a cópia só conta com `PRAGMA integrity_check` = ok.
const CODIGO_WORKER = `
const { workerData } = require("node:worker_threads");
const { DatabaseSync } = require("node:sqlite");
const { origem, destino } = workerData;
const fonte = new DatabaseSync(origem, { readOnly: true });
try {
  fonte.exec("VACUUM INTO '" + destino.replaceAll("'", "''") + "'");
} finally {
  fonte.close();
}
const copia = new DatabaseSync(destino, { readOnly: true });
let linhas;
try {
  linhas = copia.prepare("PRAGMA integrity_check").all();
} finally {
  copia.close();
}
const resultado = linhas.map((linha) => Object.values(linha)[0]).join("; ");
if (resultado !== "ok") throw new Error("integrity_check: " + resultado.slice(0, 200));
`;

export function copiarSqliteNumWorker(origem: string, destino: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const worker = new NodeWorkerThreads.Worker(CODIGO_WORKER, {
      eval: true,
      workerData: { origem, destino },
    });
    let falha: unknown = null;
    worker.once("error", (erro) => {
      falha = erro;
    });
    worker.once("exit", (codigoSaida) => {
      if (falha !== null) reject(falha);
      else if (codigoSaida !== 0)
        reject(new Error(`The SQLite copy worker exited with ${codigoSaida}.`));
      else resolve();
    });
  });
}
