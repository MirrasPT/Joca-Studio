// Joca Studio — U3: marcadores do browser interno, guardados em `<stateDir>/joca-marcadores.json`
// (`~/.joca-studio/userdata/` na app instalada). A web chega cá pela ponte `jocaDesktop`.
// Cada alteração lê o ficheiro, aplica a operação e grava por cima com um ficheiro temporário +
// rename, uma de cada vez. Um ficheiro que não se consegue ler nunca é reescrito: o erro sobe.
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as DesktopEnvironment from "../../app/DesktopEnvironment.ts";
import { makeIpcMethod } from "../../ipc/DesktopIpc.ts";
import {
  addMarcador,
  BAR_ID,
  editMarcador,
  EMPTY_MARCADORES,
  type MarcadoresImportados,
  MarcadoresSchema,
  mergeImportados,
  moveMarcador,
  removeMarcador,
  type Marcadores,
  type MarcadorOp,
} from "./arvore.ts";
import {
  JOCA_ADD_BOOKMARK_CHANNEL,
  JOCA_EDIT_BOOKMARK_CHANNEL,
  JOCA_LIST_BOOKMARKS_CHANNEL,
  JOCA_MOVE_BOOKMARK_CHANNEL,
  JOCA_REMOVE_BOOKMARK_CHANNEL,
} from "./marcadoresChannel.ts";

const FILE_NAME = "joca-marcadores.json";

export class JocaBookmarksStoreError extends Schema.TaggedError<JocaBookmarksStoreError>()(
  "JocaBookmarksStoreError",
  {
    reason: Schema.Literals([
      "unreadable",
      "corrupt",
      "write-failed",
      "not-found",
      "root",
      "not-a-folder",
      "cycle",
    ]),
    path: Schema.String,
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return `Bookmarks ${this.reason} (${this.path}).`;
  }
}

const MarcadoresJson = Schema.fromJsonString(MarcadoresSchema);
const decodeMarcadores = Schema.decodeEffect(MarcadoresJson);
const encodeMarcadores = Schema.encodeEffect(MarcadoresJson);
const writeLock = Semaphore.makeUnsafe(1);

const bookmarksPath = Effect.gen(function* () {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  return environment.path.join(environment.stateDir, FILE_NAME);
});

const readMarcadores = Effect.fn("joca.marcadores.read")(function* (file: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  const raw = yield* fileSystem.readFileString(file).pipe(
    Effect.catchTags({
      PlatformError: (cause) =>
        cause.reason._tag === "NotFound"
          ? Effect.undefined
          : Effect.fail(new JocaBookmarksStoreError({ reason: "unreadable", path: file, cause })),
    }),
  );
  if (raw === undefined) return EMPTY_MARCADORES;
  return yield* decodeMarcadores(raw).pipe(
    Effect.mapError(
      (cause) => new JocaBookmarksStoreError({ reason: "corrupt", path: file, cause }),
    ),
  );
});

const writeMarcadores = Effect.fn("joca.marcadores.write")(function* (
  file: string,
  tree: Marcadores,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const temporary = `${file}.${SecureRandom.uuidV4Unsafe()}.tmp`;
  const json = yield* encodeMarcadores(tree).pipe(
    Effect.mapError(
      (cause) => new JocaBookmarksStoreError({ reason: "write-failed", path: file, cause }),
    ),
  );
  yield* fileSystem.makeDirectory(path.dirname(file), { recursive: true }).pipe(
    Effect.andThen(fileSystem.writeFileString(temporary, json)),
    Effect.andThen(fileSystem.rename(temporary, file)),
    Effect.tapError(() => fileSystem.remove(temporary).pipe(Effect.ignore)),
    Effect.mapError(
      (cause) => new JocaBookmarksStoreError({ reason: "write-failed", path: file, cause }),
    ),
  );
});

const mutate = (change: (tree: Marcadores) => MarcadorOp) =>
  writeLock.withPermit(
    Effect.gen(function* () {
      const file = yield* bookmarksPath;
      const result = change(yield* readMarcadores(file));
      if (!result.ok)
        return yield* new JocaBookmarksStoreError({ reason: result.reason, path: file });
      yield* writeMarcadores(file, result.tree);
      return result.tree;
    }),
  );

/** Junta marcadores importados de outro browser (ver `mergeImportados`) e devolve a árvore gravada. */
export const saveImportedBookmarks = Effect.fn("joca.marcadores.saveImported")(function* (
  imported: MarcadoresImportados,
  sourceName: string,
) {
  return yield* mutate((tree) => ({
    ok: true,
    tree: mergeImportados(tree, imported, sourceName, () => SecureRandom.uuidV4Unsafe()),
  }));
});

const Tree = MarcadoresSchema;

export const listBookmarks = makeIpcMethod({
  channel: JOCA_LIST_BOOKMARKS_CHANNEL,
  payload: Schema.Void,
  result: Tree,
  handler: Effect.fn("joca.marcadores.list")(function* () {
    return yield* readMarcadores(yield* bookmarksPath);
  }),
});

/** Sem `url` cria uma pasta. Sem `parentId` vai para o fim da barra. */
export const addBookmark = makeIpcMethod({
  channel: JOCA_ADD_BOOKMARK_CHANNEL,
  payload: Schema.Struct({
    parentId: Schema.optional(Schema.String),
    index: Schema.optional(Schema.Number),
    title: Schema.String,
    url: Schema.optional(Schema.String),
  }),
  result: Tree,
  handler: Effect.fn("joca.marcadores.add")(function* (input) {
    const id = SecureRandom.uuidV4Unsafe();
    return yield* mutate((tree) =>
      addMarcador(
        tree,
        input.parentId ?? BAR_ID,
        input.url === undefined
          ? { type: "folder", id, title: input.title, children: [] }
          : { type: "url", id, title: input.title, url: input.url },
        input.index,
      ),
    );
  }),
});

export const editBookmark = makeIpcMethod({
  channel: JOCA_EDIT_BOOKMARK_CHANNEL,
  payload: Schema.Struct({
    id: Schema.String,
    title: Schema.optional(Schema.String),
    url: Schema.optional(Schema.String),
  }),
  result: Tree,
  handler: Effect.fn("joca.marcadores.edit")(function* (input) {
    return yield* mutate((tree) => editMarcador(tree, input.id, input));
  }),
});

export const removeBookmark = makeIpcMethod({
  channel: JOCA_REMOVE_BOOKMARK_CHANNEL,
  payload: Schema.Struct({ id: Schema.String }),
  result: Tree,
  handler: Effect.fn("joca.marcadores.remove")(function* (input) {
    return yield* mutate((tree) => removeMarcador(tree, input.id));
  }),
});

export const moveBookmark = makeIpcMethod({
  channel: JOCA_MOVE_BOOKMARK_CHANNEL,
  payload: Schema.Struct({
    id: Schema.String,
    parentId: Schema.String,
    index: Schema.optional(Schema.Number),
  }),
  result: Tree,
  handler: Effect.fn("joca.marcadores.move")(function* (input) {
    return yield* mutate((tree) => moveMarcador(tree, input.id, input.parentId, input.index));
  }),
});
