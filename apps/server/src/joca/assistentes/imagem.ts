import { JocaAssistantsError, type JocaAssistantImageInput } from "@t3tools/contracts";
import { imageMimeTypeFromBytes } from "@t3tools/shared/image";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { resolveAttachmentPathById } from "../../attachmentStore.ts";
import { erroDeDisco } from "./criar.ts";
import type { StoredImage } from "./JocaAssistentes.ts";

const PASTA = ".perfil";
const MAXIMO_DE_BYTES = 8 * 1024 * 1024;
const EXTENSAO: Readonly<Record<string, string>> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
};
const FICHEIRO = /^[0-9a-f]{12}\.(?:png|jpg|webp|gif)$/u;
const ICONE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;

const invalida = (detail: string) => new JocaAssistantsError({ reason: "invalid", detail });

/** Null for a name this module did not write, so a stored value never reaches another file. */
export const caminhoDaImagem = (path: Path.Path, secretaria: string, ficheiro: string) =>
  FICHEIRO.test(ficheiro) ? path.join(secretaria, PASTA, ficheiro) : null;

/** Copies an uploaded image into the assistant's folder and returns what its row stores. */
export const guardarImagem = Effect.fn("JocaAssistentes.guardarImagem")(function* (input: {
  readonly secretaria: string;
  readonly attachmentsDir: string;
  readonly image: JocaAssistantImageInput;
}): Effect.fn.Return<
  StoredImage,
  JocaAssistantsError,
  FileSystem.FileSystem | Path.Path | Digest.Digest
> {
  if ("icon" in input.image) {
    if (!ICONE.test(input.image.icon)) return yield* invalida("This icon does not exist.");
    return { kind: "icon", name: input.image.icon };
  }
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const origem = resolveAttachmentPathById({
    attachmentsDir: input.attachmentsDir,
    attachmentId: input.image.attachmentId,
  });
  if (origem === null) return yield* invalida("The image was not found. Upload it again.");
  const info = yield* fileSystem
    .stat(origem)
    .pipe(Effect.mapError(() => erroDeDisco("Could not read the image.")));
  if (info.size > MAXIMO_DE_BYTES) return yield* invalida("The image is larger than 8 MB.");
  const bytes = yield* fileSystem
    .readFile(origem)
    .pipe(Effect.mapError(() => erroDeDisco("Could not read the image.")));
  const extensao = EXTENSAO[imageMimeTypeFromBytes(bytes) ?? ""];
  if (extensao === undefined) {
    return yield* invalida("The image has to be a PNG, JPEG, WebP or GIF.");
  }
  const digest = yield* Digest.Digest;
  const resumo = yield* digest.digest(Digest.sha256, bytes).pipe(
    Effect.map(Hex.encode),
    Effect.mapError(() => erroDeDisco("Could not read the image.")),
  );
  const file = `${resumo.slice(0, 12)}.${extensao}`;
  const pasta = path.join(input.secretaria, PASTA);
  const temporario = path.join(pasta, `${file}.tmp`);
  yield* fileSystem.makeDirectory(pasta, { recursive: true, mode: 0o700 }).pipe(
    Effect.andThen(fileSystem.writeFile(temporario, bytes, { mode: 0o600 })),
    Effect.andThen(fileSystem.rename(temporario, path.join(pasta, file))),
    Effect.mapError(() => erroDeDisco("Could not save the image.")),
  );
  return { kind: "file", file };
});

/** Drops the images the row no longer names. Best effort: a leftover file only takes space. */
export const limparImagens = Effect.fn("JocaAssistentes.limparImagens")(function* (
  secretaria: string,
  atual: StoredImage | null,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const pasta = path.join(secretaria, PASTA);
  const fica = atual?.kind === "file" ? atual.file : null;
  const nomes = yield* fileSystem.readDirectory(pasta).pipe(Effect.orElseSucceed(() => []));
  yield* Effect.forEach(
    nomes.filter((nome) => FICHEIRO.test(nome) && nome !== fica),
    (nome) => fileSystem.remove(path.join(pasta, nome)),
    { discard: true },
  ).pipe(Effect.ignoreCause({ log: true }));
});
