// JOCA: REG — os ficheiros do registo e dos dados das regras e limites em <stateDir>/joca-reg/,
// fora da pasta do JOCA (que é o cwd dele). Pastas 0700, ficheiros 0600. O registo é um JSONL por
// dia UTC, só acrescentado e apagado por ficheiro inteiro; os JSON gravam com temporário + rename.
import { JocaLogEntry, JocaRegError } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as ServerConfig from "../../../../config.ts";
import { lerJson } from "../../rotinas/ficheiros.ts";
import { JOCA_REG_DIR } from "../tipos.ts";

const PASTA_DO_REGISTO = "registo";
const NOME_DO_DIA = /^(\d{4}-\d{2}-\d{2})\.jsonl$/;

// One per process: several layer graphs may each build the services that write these files.
export const cadeadoDoReg = Semaphore.makeUnsafe(1);

const erroDeEscrita = (caminho: string) =>
  new JocaRegError({
    reason: "io",
    detail: `Could not write ${caminho.split(/[\\/]/).slice(-2).join("/")}.`,
  });

/** `<stateDir>/joca-reg/...partes`, creating `joca-reg` (and `registo`) as 0700. */
const pastaReg = Effect.fn("JocaRegisto.pastaReg")(function* (...partes: ReadonlyArray<string>) {
  const config = yield* ServerConfig.ServerConfig;
  const path = yield* Path.Path;
  const fileSystem = yield* FileSystem.FileSystem;
  const pasta = path.join(config.stateDir, JOCA_REG_DIR);
  const alvo = path.join(pasta, ...partes);
  const dir = partes[0] === PASTA_DO_REGISTO ? path.join(pasta, PASTA_DO_REGISTO) : pasta;
  yield* fileSystem
    .makeDirectory(dir, { recursive: true, mode: 0o700 })
    .pipe(Effect.mapError(() => erroDeEscrita(dir)));
  return alvo;
});

const caminhoDoDia = (dia: string) => pastaReg(PASTA_DO_REGISTO, `${dia}.jsonl`);

/** Appends one JSON line per entry; the caller holds `cadeadoDoReg`. Returns the bytes written. */
export const acrescentar = Effect.fn("JocaRegisto.acrescentar")(function* (
  dia: string,
  linhas: ReadonlyArray<string>,
) {
  if (linhas.length === 0) return 0;
  const fileSystem = yield* FileSystem.FileSystem;
  const caminho = yield* caminhoDoDia(dia);
  const texto = `${linhas.join("\n")}\n`;
  yield* fileSystem
    .writeFileString(caminho, texto, { flag: "a", mode: 0o600 })
    .pipe(Effect.mapError(() => erroDeEscrita(caminho)));
  return Buffer.byteLength(texto, "utf8");
});

/** Size in bytes of a day's file; 0 when it does not exist. */
export const tamanhoDoDia = Effect.fn("JocaRegisto.tamanhoDoDia")(function* (dia: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  const caminho = yield* caminhoDoDia(dia);
  return yield* fileSystem.stat(caminho).pipe(
    Effect.map((info) => Number(info.size)),
    Effect.orElseSucceed(() => 0),
  );
});

const decodificarLinha = Schema.decodeUnknownOption(Schema.fromJsonString(JocaLogEntry));

/** A day's entries in file order. Missing → empty; unreadable lines are skipped and counted. */
export const lerDia = Effect.fn("JocaRegisto.lerDia")(function* (dia: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  const caminho = yield* caminhoDoDia(dia).pipe(Effect.orElseSucceed(() => null));
  if (caminho === null) return [] as ReadonlyArray<JocaLogEntry>;
  const texto = yield* fileSystem
    .readFileString(caminho)
    .pipe(
      Effect.catch((error) =>
        error.reason._tag === "NotFound"
          ? Effect.succeed("")
          : Effect.logWarning("JOCA could not read a log file", { dia, cause: error }).pipe(
              Effect.as(""),
            ),
      ),
    );
  const entradas: Array<JocaLogEntry> = [];
  let ilegiveis = 0;
  for (const linha of texto.split("\n")) {
    if (linha.trim() === "") continue;
    const entrada = decodificarLinha(linha);
    if (Option.isSome(entrada)) entradas.push(entrada.value);
    else ilegiveis++;
  }
  if (ilegiveis > 0) {
    yield* Effect.logWarning("JOCA skipped unreadable log lines", { dia, ilegiveis });
  }
  return entradas as ReadonlyArray<JocaLogEntry>;
});

/** The days that have a log file, oldest first. */
export const listarDias = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const pasta = yield* pastaReg(PASTA_DO_REGISTO).pipe(Effect.orElseSucceed(() => null));
  if (pasta === null) return [] as ReadonlyArray<string>;
  const nomes = yield* fileSystem
    .readDirectory(pasta)
    .pipe(
      Effect.catch((cause) =>
        Effect.logWarning("JOCA could not list its log files", { cause }).pipe(
          Effect.as([] as Array<string>),
        ),
      ),
    );
  return nomes
    .flatMap((nome) => {
      const dia = NOME_DO_DIA.exec(nome)?.[1];
      return dia === undefined ? [] : [dia];
    })
    .toSorted();
});

export const apagarDia = Effect.fn("JocaRegisto.apagarDia")(function* (dia: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  const caminho = yield* caminhoDoDia(dia);
  yield* fileSystem.remove(caminho, { force: true });
});

/** UTC day of an ISO instant. */
export const diaDe = (iso: string): string =>
  DateTime.formatIso(DateTime.makeUnsafe(iso)).slice(0, 10);

/** The day `dias` days before `diaUtc`. */
export const diaMenos = (diaUtc: string, dias: number): string =>
  DateTime.formatIso(
    DateTime.makeUnsafe(Date.parse(`${diaUtc}T00:00:00.000Z`) - dias * 86_400_000),
  ).slice(0, 10);

/** The log files older than `dias` days before `hojeUtc`. */
export const ficheirosAApagar = (
  nomes: ReadonlyArray<string>,
  hojeUtc: string,
  dias: number,
): ReadonlyArray<string> => {
  const limite = diaMenos(hojeUtc, dias);
  return nomes.filter((nome) => {
    const dia = NOME_DO_DIA.exec(nome)?.[1];
    return dia !== undefined && dia < limite;
  });
};

/** Missing or unreadable → None (logged). */
export const lerJsonReg = <A, I>(nome: string, schema: Schema.Codec<A, I>) =>
  pastaReg(nome).pipe(
    Effect.flatMap((caminho) => lerJson(caminho, schema)),
    Effect.orElseSucceed(() => Option.none<A>()),
  );

/** Temporary file + rename, 0600. The caller holds `cadeadoDoReg`. */
export const gravarJsonReg = Effect.fn("JocaRegisto.gravarJsonReg")(function* <A, I>(
  nome: string,
  schema: Schema.Codec<A, I>,
  valor: A,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const caminho = yield* pastaReg(nome);
  const texto = yield* Schema.encodeEffect(Schema.fromJsonString(schema))(valor).pipe(
    Effect.mapError(() => erroDeEscrita(caminho)),
  );
  yield* fileSystem.writeFileString(`${caminho}.tmp`, texto, { mode: 0o600 }).pipe(
    Effect.andThen(fileSystem.rename(`${caminho}.tmp`, caminho)),
    Effect.mapError(() => erroDeEscrita(caminho)),
  );
});
