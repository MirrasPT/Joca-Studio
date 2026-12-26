// oxlint-disable effecttsgo/node-builtin-import -- lê pastas de cópias e bases SQLite fora de qualquer fibra.
// Joca Studio — «Voltar à versão anterior»: qual é, e se os dados de agora lhe servem. A prova é a cópia
// feita quando se saiu dela: tem a base com as migrações que ela conhece.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

import { eMaisNova } from "./versoes.ts";

const BASE = "statev2.sqlite";
const NOME_COPIA = /^\d{4}-\d{2}-\d{2}_\d{6}_v(\d+\.\d+\.\d+)$/;

export type Anterior =
  | { readonly estado: "nenhuma" }
  | { readonly estado: "serve"; readonly versao: string }
  | { readonly estado: "nao-serve"; readonly versao: string; readonly migracoes: string[] };

/** As migrações aplicadas numa base, como `190_Nome`. Lança se não for uma base do Studio. */
function lerMigracoes(base: string): string[] {
  const db = new NodeSqlite.DatabaseSync(base, { readOnly: true });
  try {
    return db
      .prepare("SELECT migration_id, name FROM effect_sql_migrations ORDER BY migration_id")
      .all()
      .map((linha) => `${String(linha.migration_id)}_${String(linha.name)}`);
  } finally {
    db.close();
  }
}

export async function procurarAnterior(input: {
  /** `<casa>/.joca-studio-copias` */
  readonly copias: string;
  /** O stateDir de agora. */
  readonly dados: string;
  readonly versaoInstalada: string;
}): Promise<Anterior> {
  const nomes = await NodeFSP.readdir(input.copias).catch((erro: unknown) => {
    if ((erro as { code?: string }).code === "ENOENT") return [];
    throw erro;
  });
  // Da mais recente para a mais antiga: a primeira de uma versão mais velha é a que se usava antes.
  for (const nome of nomes.sort().reverse()) {
    const versao = NOME_COPIA.exec(nome)?.[1];
    if (versao === undefined || !eMaisNova(input.versaoInstalada, versao)) continue;
    let conhecidas: Set<string>;
    try {
      conhecidas = new Set(lerMigracoes(NodePath.join(input.copias, nome, "userdata", BASE)));
    } catch {
      // Uma cópia que ficou a meio não prova nada.
      continue;
    }
    const migracoes = lerMigracoes(NodePath.join(input.dados, BASE)).filter(
      (migracao) => !conhecidas.has(migracao),
    );
    return migracoes.length === 0
      ? { estado: "serve", versao }
      : { estado: "nao-serve", versao, migracoes };
  }
  return { estado: "nenhuma" };
}
