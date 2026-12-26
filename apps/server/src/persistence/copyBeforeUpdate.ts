// oxlint-disable effecttsgo/node-builtin-import -- runs inside migrations, which only have a SqlClient.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import * as Effect from "effect/Effect";
import * as Migrator from "effect/sql/Migrator";
import * as SqlClient from "effect/sql/SqlClient";

export const COPIES_FOLDER = "antes-de-atualizar";
const MiB = 1024 * 1024;

const failed = (message: string, cause?: unknown) =>
  new Migrator.MigrationError({ kind: "Failed", message, cause });

/**
 * Saves the database as `antes-de-atualizar/statev2-<head>.sqlite` before an update an older build
 * cannot open. Without room for the copy the update stops, and the database stays as it was.
 */
export const copyBeforeUpdate = Effect.fn("copyBeforeUpdate")(function* (head: number) {
  const sql = yield* SqlClient.SqlClient;
  const [db] = yield* sql<{ file: string; bytes: number }>`
    SELECT file, (page_count - freelist_count) * page_size AS bytes
    FROM pragma_database_list, pragma_page_count, pragma_freelist_count, pragma_page_size
    WHERE name = 'main'
  `;
  // An in-memory database has no file.
  if (!db?.file) return;
  const directory = NodePath.join(NodePath.dirname(db.file), COPIES_FOLDER);
  const target = NodePath.join(directory, `statev2-${head}.sqlite`);
  const partial = `${target}.partial`;
  const attempt = <A>(run: () => Promise<A>) =>
    Effect.tryPromise({
      try: run,
      catch: (cause) =>
        failed(
          `Could not save a copy of the database in ${directory}. Nothing was updated.`,
          cause,
        ),
    });

  yield* attempt(() => NodeFSP.mkdir(directory, { recursive: true, mode: 0o700 }));
  // A start that was cut short leaves one behind, and VACUUM INTO refuses an existing file.
  yield* attempt(() => NodeFSP.rm(partial, { force: true }));
  const volume = yield* attempt(() => NodeFSP.statfs(directory));
  const needed = Math.ceil(db.bytes * 1.1);
  const missing = needed - volume.bavail * volume.bsize;
  if (missing > 0) {
    return yield* failed(
      `Before updating, the app saves a copy of its database in ${directory}, and the disk is ${Math.ceil(missing / MiB)} MB short. Free that space and open the app again. Nothing was updated.`,
    );
  }
  yield* Effect.log("Saving a copy of the database before updating it").pipe(
    Effect.annotateLogs({ target, bytes: db.bytes }),
  );
  yield* sql`VACUUM INTO ${partial}`.pipe(
    Effect.tapError(() => Effect.ignore(attempt(() => NodeFSP.rm(partial, { force: true })))),
  );
  yield* attempt(() => NodeFSP.chmod(partial, 0o600));
  yield* attempt(() => NodeFSP.rename(partial, target));
});
