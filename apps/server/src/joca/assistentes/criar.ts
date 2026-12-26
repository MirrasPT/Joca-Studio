import { JocaAssistantsError } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import {
  ASSISTENTE_AGENTS_MD,
  JOCA_ASSISTANT_CLAUDE_MD,
  ASSISTENTE_PREFERENCIAS_MD,
} from "../assistente/identidade.ts";

export const PASTA_DOS_ASSISTENTES = "assistentes";
/** Inside the above: the folders of deleted assistants. */
export const PASTA_DOS_APAGADOS = ".apagados";

/** Where new assistants keep their folders. Existing ones are read from `assistants.workspace_root`. */
export const raizDosAssistentes = (baseDir: string, path: Path.Path) =>
  path.resolve(baseDir, PASTA_DOS_ASSISTENTES);

export const INSTRUCOES = "INSTRUCOES.md";

export const erroDeDisco = (detail: string) => new JocaAssistantsError({ reason: "io", detail });

/** `wx`: never over what the person changed. */
const semear = Effect.fnUntraced(function* (ficheiro: string, texto: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  yield* fileSystem.writeFileString(ficheiro, texto, { flag: "wx", mode: 0o600 }).pipe(
    Effect.catchIf(
      (error) => error.reason._tag === "AlreadyExists",
      () => Effect.void,
    ),
  );
});

export const semearSecretaria = Effect.fn("JocaAssistentes.semearSecretaria")(function* (
  pasta: string,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  yield* fileSystem.makeDirectory(path.join(pasta, "memoria"), { recursive: true, mode: 0o700 });
  yield* semear(path.join(pasta, "AGENTS.md"), ASSISTENTE_AGENTS_MD);
  yield* semear(path.join(pasta, "CLAUDE.md"), JOCA_ASSISTANT_CLAUDE_MD);
  yield* semear(path.join(pasta, "PREFERENCIAS.md"), ASSISTENTE_PREFERENCIAS_MD);
});

/**
 * Written last: its presence is how a restart tells a folder it can finish from one it has to undo,
 * because the instructions are nowhere else.
 */
export const escreverInstrucoes = Effect.fn("JocaAssistentes.escreverInstrucoes")(function* (
  pasta: string,
  instrucoes: string,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const temporario = path.join(pasta, `.${INSTRUCOES}.tmp`);
  yield* fileSystem.writeFileString(temporario, `${instrucoes.trim()}\n`, { mode: 0o600 });
  yield* fileSystem.rename(temporario, path.join(pasta, INSTRUCOES));
});
