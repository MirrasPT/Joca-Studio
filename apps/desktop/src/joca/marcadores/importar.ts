// Joca Studio — U3: marcadores de outros browsers, só leitura. Chromium: JSON `Bookmarks` (e
// `AccountBookmarks`), raízes `bookmark_bar`/`other`/`synced` (`bookmark_codec.cc`). Firefox:
// `moz_bookmarks` + `moz_places` de uma cópia do `places.sqlite` (`nsPlacesTables.h`).
// A ligação ao assistente «Import from» (`preview/BrowserImport/**`) é feita noutro sítio.
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { snapshotCookieDatabase } from "../../preview/BrowserImport/CookieDatabase.ts";
import type { Marcador, MarcadoresImportados } from "./arvore.ts";

export interface ResultadoImportacao extends MarcadoresImportados {
  /** Entradas que não eram marcador nem pasta reconhecível (e separadores do Firefox). */
  readonly skipped: number;
}

export class JocaBookmarksImportError extends Schema.TaggedError<JocaBookmarksImportError>()(
  "JocaBookmarksImportError",
  {
    reason: Schema.Literals(["not-found", "unreadable", "invalid"]),
    path: Schema.String,
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return `Could not import bookmarks (${this.reason}) from ${this.path}.`;
  }
}

// ── Chromium ──────────────────────────────────────────────────────────────────

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Normaliza um ficheiro `Bookmarks` já lido; entradas estranhas contam em `skipped` e não param o resto. */
export function parseChromiumBookmarks(json: unknown): ResultadoImportacao {
  let skipped = 0;
  const node = (raw: unknown): Marcador | undefined => {
    if (!isRecord(raw)) {
      skipped++;
      return undefined;
    }
    const id = typeof raw.guid === "string" ? raw.guid : String(raw.id ?? "");
    const title = typeof raw.name === "string" ? raw.name : "";
    if (raw.type === "url" && typeof raw.url === "string") {
      return { type: "url", id, title, url: raw.url };
    }
    if (raw.type === "folder" && Array.isArray(raw.children)) {
      return { type: "folder", id, title, children: nodes(raw.children) };
    }
    skipped++;
    return undefined;
  };
  const nodes = (raw: ReadonlyArray<unknown>): ReadonlyArray<Marcador> =>
    raw.flatMap((entry) => node(entry) ?? []);
  const root = (raw: unknown): ReadonlyArray<Marcador> =>
    isRecord(raw) && Array.isArray(raw.children) ? nodes(raw.children) : [];

  const roots = isRecord(json) && isRecord(json.roots) ? json.roots : undefined;
  if (!roots) throw new Error("A Chromium Bookmarks file has a `roots` object.");
  const synced = root(roots.synced);
  const other = root(roots.other);
  return {
    bar: root(roots.bookmark_bar),
    other:
      synced.length === 0
        ? other
        : [...other, { type: "folder", id: "synced", title: "Mobile bookmarks", children: synced }],
    skipped,
  };
}

const decodeJson = Schema.decodeEffect(Schema.fromJsonString(Schema.Unknown));

/** Lê `Bookmarks` (e `AccountBookmarks`, se existir) da pasta de um perfil Chromium. */
export const importChromiumBookmarks = Effect.fn("joca.marcadores.importChromium")(function* (
  profileDir: string,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const read = Effect.fn("joca.marcadores.importChromium.read")(function* (
    name: string,
    optional: boolean,
  ) {
    const file = path.join(profileDir, name);
    const raw = yield* fileSystem.readFileString(file).pipe(
      Effect.catchTags({
        PlatformError: (cause) =>
          cause.reason._tag === "NotFound" && optional
            ? Effect.undefined
            : Effect.fail(
                new JocaBookmarksImportError({
                  reason: cause.reason._tag === "NotFound" ? "not-found" : "unreadable",
                  path: file,
                  cause,
                }),
              ),
      }),
    );
    if (raw === undefined) return undefined;
    const json = yield* decodeJson(raw).pipe(
      Effect.mapError(
        (cause) => new JocaBookmarksImportError({ reason: "invalid", path: file, cause }),
      ),
    );
    return yield* Effect.try({
      try: () => parseChromiumBookmarks(json),
      catch: (cause) => new JocaBookmarksImportError({ reason: "invalid", path: file, cause }),
    });
  });
  const local = yield* read("Bookmarks", false);
  const account = yield* read("AccountBookmarks", true);
  if (!local) return yield* new JocaBookmarksImportError({ reason: "not-found", path: profileDir });
  if (!account) return local;
  return {
    bar: [...local.bar, ...account.bar],
    other: [...local.other, ...account.other],
    skipped: local.skipped + account.skipped,
  } satisfies ResultadoImportacao;
});

// ── Firefox ───────────────────────────────────────────────────────────────────

// `toolkit/components/places/Bookmarks.sys.mjs` (verificado 2026-11-17): TYPE_BOOKMARK 1,
// TYPE_FOLDER 2, TYPE_SEPARATOR 3 e os guid das raízes abaixo.
const FIREFOX_TYPE_BOOKMARK = 1;
const FIREFOX_TYPE_FOLDER = 2;
const FIREFOX_TOOLBAR = "toolbar_____";
const FIREFOX_MENU = "menu________";
const FIREFOX_UNFILED = "unfiled_____";
const FIREFOX_MOBILE = "mobile______";

export const FirefoxBookmarkRow = Schema.Struct({
  id: Schema.Number,
  type: Schema.Number,
  parent: Schema.NullOr(Schema.Number),
  title: Schema.NullOr(Schema.String),
  guid: Schema.NullOr(Schema.String),
  url: Schema.NullOr(Schema.String),
});
export type FirefoxBookmarkRow = typeof FirefoxBookmarkRow.Type;
const decodeFirefoxRows = Schema.decodeUnknownEffect(Schema.Array(FirefoxBookmarkRow));

/** Monta a árvore a partir das linhas já ordenadas por `parent, position`. */
function buildFirefoxBookmarks(rows: ReadonlyArray<FirefoxBookmarkRow>): ResultadoImportacao {
  const byParent = new Map<number, FirefoxBookmarkRow[]>();
  for (const row of rows) {
    if (row.parent === null) continue;
    const siblings = byParent.get(row.parent) ?? [];
    siblings.push(row);
    byParent.set(row.parent, siblings);
  }
  let skipped = 0;
  const children = (id: number): ReadonlyArray<Marcador> =>
    (byParent.get(id) ?? []).flatMap((row): ReadonlyArray<Marcador> => {
      const title = row.title ?? "";
      const id = row.guid ?? String(row.id);
      // `place:` são pesquisas guardadas do Firefox («Mais visitados»), não páginas.
      if (row.type === FIREFOX_TYPE_BOOKMARK && row.url && !row.url.startsWith("place:")) {
        return [{ type: "url", id, title, url: row.url }];
      }
      if (row.type === FIREFOX_TYPE_FOLDER) {
        return [{ type: "folder", id, title, children: children(row.id) }];
      }
      skipped++;
      return [];
    });
  const root = (guid: string) => {
    const row = rows.find((candidate) => candidate.guid === guid);
    return row ? children(row.id) : [];
  };
  const asFolder = (guid: string, title: string): ReadonlyArray<Marcador> => {
    const items = root(guid);
    return items.length === 0 ? [] : [{ type: "folder", id: guid, title, children: items }];
  };
  return {
    bar: root(FIREFOX_TOOLBAR),
    other: [
      ...root(FIREFOX_UNFILED),
      ...asFolder(FIREFOX_MENU, "Bookmarks Menu"),
      ...asFolder(FIREFOX_MOBILE, "Mobile bookmarks"),
    ],
    skipped,
  };
}

const isImportError = Schema.is(JocaBookmarksImportError);

/** Lê `places.sqlite` de um perfil Firefox, a partir de uma cópia (o Firefox pode estar aberto). */
export const importFirefoxBookmarks = Effect.fn("joca.marcadores.importFirefox")(
  function* (profileDir: string) {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const places = path.join(profileDir, "places.sqlite");
    if (!(yield* fileSystem.exists(places))) {
      return yield* new JocaBookmarksImportError({ reason: "not-found", path: places });
    }
    const snapshot = yield* snapshotCookieDatabase(places, "joca-bookmarks-import-");
    const rows = yield* Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      return yield* decodeFirefoxRows(
        yield* sql`
          select b.id, b.type, b.parent, b.title, b.guid, p.url
            from moz_bookmarks b
            left join moz_places p on p.id = b.fk
           order by b.parent, b.position
        `,
      );
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: snapshot, readonly: true })));
    return buildFirefoxBookmarks(rows);
  },
  (effect, profileDir) =>
    effect.pipe(
      Effect.mapError((cause) =>
        isImportError(cause)
          ? cause
          : new JocaBookmarksImportError({ reason: "unreadable", path: profileDir, cause }),
      ),
    ),
);
