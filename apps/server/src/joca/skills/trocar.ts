/** Puts a skill's folder in place of another, and can still put the one that was there back. */
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

/** In a copy the app makes for an agent: one without it is the person's. */
export const MARCA = ".joca-copia";

const comRetentativa = <A, E, R>(efeito: Effect.Effect<A, E, R>) =>
  Effect.retry(efeito, { times: 2 });

/**
 * What was at `destino` waits beside it until `largar`. On Windows a file open in another program
 * stops the folder from moving: then nothing changed, or `repor` undoes it.
 */
export const trocarPasta = Effect.fn("trocarPasta")(function* (
  origem: string,
  destino: string,
  marca: boolean,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const ao = (fim: string) => path.join(path.dirname(destino), `.${path.basename(destino)}.${fim}`);
  const nova = ao("tmp");
  const antiga = ao("antes");
  const falhada = ao("falhada");
  const apagar = (caminho: string) => fileSystem.remove(caminho, { recursive: true, force: true });
  const devolver = comRetentativa(fileSystem.rename(antiga, destino));

  // The app stopped half way through the last one.
  if (yield* fileSystem.exists(antiga)) {
    yield* (yield* fileSystem.exists(destino)) ? apagar(antiga) : devolver;
  }
  yield* apagar(nova);
  yield* apagar(falhada);
  yield* fileSystem.makeDirectory(path.dirname(destino), { recursive: true, mode: 0o700 });
  yield* fileSystem.copy(origem, nova);
  if (marca) yield* fileSystem.writeFileString(path.join(nova, MARCA), "");
  const havia = yield* fileSystem.exists(destino);
  if (havia) yield* comRetentativa(fileSystem.rename(destino, antiga));
  yield* comRetentativa(fileSystem.rename(nova, destino)).pipe(
    Effect.tapError(() => (havia ? devolver : Effect.void)),
  );
  return {
    // Moved away and not deleted: half a folder left there would pass for the good one.
    repor: comRetentativa(fileSystem.rename(destino, falhada)).pipe(
      Effect.andThen(havia ? devolver : Effect.void),
      Effect.andThen(Effect.ignore(apagar(falhada))),
    ),
    largar: Effect.ignore(apagar(antiga)),
  };
});
