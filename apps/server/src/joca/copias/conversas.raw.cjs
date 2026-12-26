// Joca Studio — SQLite work on the conversations' database, in a worker so it never blocks the server.
const { writeFileSync } = require("node:fs");
const { workerData } = require("node:worker_threads");
const { DatabaseSync } = require("node:sqlite");

// This machine's own sessions, links and approvals: they never leave it, and a restore keeps them.
const LOCAIS = [
  "auth_connect_devices",
  "auth_pairing_links",
  "auth_sessions",
  "layout_command_approvals",
  "peer_environment_links",
  "scheduled_task_webhook_replay_keys",
];
const existe = (db, tabela, esquema = "main") =>
  db
    .prepare(`SELECT 1 FROM ${esquema}.sqlite_schema WHERE type = 'table' AND name = ?`)
    .get(tabela) !== undefined;
const colunas = (db, tabela, esquema) =>
  db
    .prepare(`SELECT name FROM pragma_table_info(?, ?)`)
    .all(tabela, esquema)
    .map((linha) => String(linha.name));

const acoes = {
  exportar({ origem, destino }) {
    const vivo = new DatabaseSync(origem, { readOnly: true });
    try {
      vivo.exec("PRAGMA busy_timeout = 5000");
      vivo.prepare("VACUUM INTO ?").run(destino);
    } finally {
      vivo.close();
    }
    const copia = new DatabaseSync(destino);
    try {
      copia.exec("PRAGMA secure_delete = ON; PRAGMA foreign_keys = OFF;");
      for (const tabela of LOCAIS) if (existe(copia, tabela)) copia.exec(`DELETE FROM ${tabela}`);
    } finally {
      copia.close();
    }
  },
  verificar({ ficheiro }) {
    const db = new DatabaseSync(ficheiro, { readOnly: true });
    try {
      const linha = db.prepare("PRAGMA quick_check(1)").get();
      if (linha === undefined || Object.values(linha)[0] !== "ok") throw new Error("quick_check");
      // A file with nothing in it opens as a database with no tables.
      if (db.prepare("SELECT 1 FROM sqlite_schema LIMIT 1").get() === undefined)
        throw new Error("empty");
    } finally {
      db.close();
    }
  },
  /** Each assistant's folder as it is on this machine, in the restored database. */
  secretarias({ ficheiro, secretarias }) {
    const db = new DatabaseSync(ficheiro);
    try {
      db.exec("PRAGMA busy_timeout = 5000");
      if (!existe(db, "assistants")) return;
      const mudar = db.prepare("UPDATE assistants SET workspace_root = ? WHERE workspace_root = ?");
      db.exec("BEGIN");
      for (const { de, para } of secretarias) mudar.run(para, de);
      db.exec("COMMIT");
    } finally {
      db.close();
    }
  },
  /**
   * A restored database comes in with nothing going on by itself: the old machine may still be
   * running. See `espera.ts`, which reads the mark, and `retomar.ts`, which sends what is listed.
   */
  segurar({ ficheiro, agora, lista }) {
    const db = new DatabaseSync(ficheiro);
    const fios = new Set();
    try {
      db.exec("PRAGMA busy_timeout = 5000");
      if (existe(db, "assistants_control")) {
        db.prepare(
          `INSERT INTO assistants_control (singleton, suspended_at, suspended_by, updated_at)
           VALUES (1, ?, 'restore', ?)
           ON CONFLICT (singleton) DO UPDATE SET
             suspended_at = COALESCE(suspended_at, excluded.suspended_at),
             suspended_by = excluded.suspended_by, updated_at = excluded.updated_at`,
        ).run(agora, agora);
      }
      // What was asked and approved before the copy is of another time: it is asked again.
      if (existe(db, "assistant_permission_requests")) {
        db.exec(`UPDATE assistant_permission_requests SET state = 'expired'
                 WHERE state IN ('open', 'approved')`);
      }
      if (existe(db, "orchestration_v2_projection_runs")) {
        const paradas = "status = 'queued' AND json_extract(payload_json, '$.queueHeld') IS 1";
        // A queue the person had already held stays held after they turn the rest on.
        const soltas = db
          .prepare(
            `SELECT run_id AS id, thread_id AS fio FROM orchestration_v2_projection_runs
             WHERE status = 'queued' AND json_extract(payload_json, '$.queueHeld') IS NOT 1
               AND thread_id NOT IN
                 (SELECT thread_id FROM orchestration_v2_projection_runs WHERE ${paradas})`,
          )
          .all();
        const parar = db.prepare(
          `UPDATE orchestration_v2_projection_runs
           SET payload_json = json_set(payload_json, '$.queueHeld', json('true')) WHERE run_id = ?`,
        );
        db.exec("BEGIN");
        for (const { id, fio } of soltas) {
          parar.run(id);
          fios.add(fio);
        }
        db.exec("COMMIT");
      }
    } finally {
      db.close();
    }
    writeFileSync(lista, JSON.stringify([...fios]), { flush: true });
  },
  /** Folds the live database's WAL into it and copies its local tables into the restored one. */
  herdar({ atual, novo }) {
    const vivo = new DatabaseSync(atual);
    try {
      vivo.exec("PRAGMA busy_timeout = 5000");
      const linha = vivo.prepare("PRAGMA wal_checkpoint(TRUNCATE)").get();
      if (linha !== undefined && Number(linha.busy) !== 0)
        throw new Error("The database is in use.");
    } finally {
      vivo.close();
    }
    const db = new DatabaseSync(novo);
    try {
      db.exec("PRAGMA foreign_keys = OFF");
      db.prepare("ATTACH DATABASE ? AS atual").run(atual);
      for (const tabela of LOCAIS) {
        if (!existe(db, tabela) || !existe(db, tabela, "atual")) continue;
        const la = new Set(colunas(db, tabela, "atual"));
        const comuns = colunas(db, tabela, "main").filter((nome) => la.has(nome));
        const lista = comuns.map((nome) => `"${nome}"`).join(", ");
        db.exec("BEGIN");
        try {
          db.exec(`DELETE FROM main.${tabela}`);
          db.exec(`INSERT INTO main.${tabela} (${lista}) SELECT ${lista} FROM atual.${tabela}`);
          db.exec("COMMIT");
        } catch {
          // An older copy may lack a column this machine needs: then its devices pair again.
          db.exec("ROLLBACK");
        }
      }
      db.exec("DETACH DATABASE atual");
    } finally {
      db.close();
    }
  },
};

acoes[workerData.acao](workerData);
