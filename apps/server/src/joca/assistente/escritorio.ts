// JOCA: JOCA-V2 — o escritório do JOCA: INSTRUCOES.md e PREFERENCIAS.md na pasta dele, lidos para o
// bloco `<joca_escritorio>` do chat do JOCA e editados nas Definições. Só estes dois nomes.
import {
  JOCA_OFFICE_FILES,
  JOCA_OFFICE_MAX_LENGTH,
  type JocaOfficeFile,
  type JocaOfficeFileName,
  type JocaMemoryThreat,
} from "@t3tools/contracts";
import { fileContentRevision } from "@t3tools/shared/fileContentRevision";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Semaphore from "effect/Semaphore";

import { procurarAmeaca } from "./memoria/ameacas.ts";

/** Per file, in the turn's context; the rest stays on disk. */
export const ESCRITORIO_LIMITE_NO_TURNO = 8_000;

const MOTIVO: Record<JocaMemoryThreat, string> = {
  "hidden-instruction": "ordem escondida",
  secret: "segredo",
  exfiltration: "envio para fora",
  "invisible-characters": "caracteres invisíveis",
};

const ETIQUETA = /<\s*\/?\s*joca_(escritorio|memoria)\b/iu;

const eFicheiroDoEscritorio = (nome: string): nome is JocaOfficeFileName =>
  (JOCA_OFFICE_FILES as ReadonlyArray<string>).includes(nome);

/** Masks the lines that look like a secret or a hidden order, then cuts to the turn limit. */
export function prepararParaOTurno(texto: string): {
  readonly texto: string;
  readonly bloqueadas: number;
} {
  let bloqueadas = 0;
  const linhas = texto.split(/\r?\n/u).map((linha) => {
    const ameaca: JocaMemoryThreat | null = ETIQUETA.test(linha)
      ? "hidden-instruction"
      : procurarAmeaca(linha);
    if (ameaca === null) return linha;
    bloqueadas += 1;
    return `[BLOQUEADA: ${MOTIVO[ameaca]}]`;
  });
  const junto = linhas.join("\n").trim();
  return {
    texto:
      junto.length <= ESCRITORIO_LIMITE_NO_TURNO
        ? junto
        : `${junto.slice(0, ESCRITORIO_LIMITE_NO_TURNO)}\n[cortado: o resto está no ficheiro]`,
    bloqueadas,
  };
}

/** "" when both files are empty: then the block does not go. */
export function montarBlocoEscritorio(input: {
  readonly pasta: string;
  readonly instrucoes: string;
  readonly preferencias: string;
}): string {
  const instrucoes = prepararParaOTurno(input.instrucoes).texto;
  const preferencias = prepararParaOTurno(input.preferencias).texto;
  if (instrucoes === "" && preferencias === "") return "";
  return [
    `<joca_escritorio pasta="${input.pasta}">`,
    "[Nota de precedência: estás num chat de um assistente pessoal. Estas instruções e preferências só se aplicam a este chat e prevalecem sobre instruções globais de programação.]",
    "",
    "## INSTRUÇÕES DO ESCRITÓRIO (INSTRUCOES.md)",
    instrucoes === "" ? "(vazio)" : instrucoes,
    "",
    "## PREFERÊNCIAS DO DONO (PREFERENCIAS.md)",
    preferencias === "" ? "(vazio)" : preferencias,
    "</joca_escritorio>",
  ].join("\n");
}

export interface FicheiroLido {
  readonly nome: JocaOfficeFileName;
  readonly texto: string;
  readonly mtimeMs: number | null;
}

/** A missing file reads as ""; one that exists but cannot be read is an error. */
export const lerEscritorio = Effect.fn("JocaEscritorio.ler")(function* (pasta: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  return yield* Effect.forEach(JOCA_OFFICE_FILES, (nome) => {
    const caminho = path.join(pasta, nome);
    // The date first: a change in between then leaves an old date, which refuses the next save.
    return Effect.all([fileSystem.stat(caminho), fileSystem.readFileString(caminho)]).pipe(
      Effect.map(([info, texto]): FicheiroLido => ({
        nome,
        texto,
        mtimeMs: Option.match(info.mtime, { onNone: () => null, onSome: (d) => d.getTime() }),
      })),
      Effect.catchIf(
        (error) => error.reason._tag === "NotFound",
        () => Effect.succeed<FicheiroLido>({ nome, texto: "", mtimeMs: null }),
      ),
    );
  });
});

/** The newest change of either file, or null when neither exists. */
export const atualizadoEm = (ficheiros: ReadonlyArray<FicheiroLido>): number | null =>
  ficheiros.reduce<number | null>(
    (max, { mtimeMs }) => (mtimeMs !== null && (max === null || mtimeMs > max) ? mtimeMs : max),
    null,
  );

export const dataDe = (mtimeMs: number | null) =>
  mtimeMs === null ? null : DateTime.formatIso(DateTime.makeUnsafe(mtimeMs));

export const paraContrato = (ficheiro: FicheiroLido): JocaOfficeFile => ({
  name: ficheiro.nome,
  content: ficheiro.texto,
  updatedAt: dataDe(ficheiro.mtimeMs),
  revision: fileContentRevision(ficheiro.texto),
  blockedLines: prepararParaOTurno(ficheiro.texto).bloqueadas,
});

// One write at a time, so two devices never both find the file as they read it.
const cadeado = Semaphore.makeUnsafe(1);

/** Writes through a temporary file, so a half-written file never reaches a turn. */
export const gravarNoEscritorio = Effect.fn("JocaEscritorio.gravar")(function* (
  pasta: string,
  nome: string,
  texto: string,
  /** What the writer read. The date is all an older client sends; without either, it just writes. */
  lido: { readonly revisao?: string | undefined; readonly em?: string | null | undefined } = {},
) {
  // The RPC schema checks both too; this guard stays because the folder is the owner's.
  if (!eFicheiroDoEscritorio(nome)) return yield* Effect.fail("nome" as const);
  if (texto.length > JOCA_OFFICE_MAX_LENGTH) return yield* Effect.fail("tamanho" as const);
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  if (lido.revisao !== undefined || lido.em !== undefined) {
    const atual = (yield* lerEscritorio(pasta)).find((ficheiro) => ficheiro.nome === nome);
    const igual =
      lido.revisao === undefined
        ? dataDe(atual?.mtimeMs ?? null) === lido.em
        : fileContentRevision(atual?.texto ?? "") === lido.revisao;
    if (!igual) return yield* Effect.fail("mudou" as const);
  }
  const temporario = path.join(pasta, `.${nome}.tmp`);
  yield* fileSystem.makeDirectory(pasta, { recursive: true });
  yield* fileSystem.writeFileString(temporario, texto);
  yield* fileSystem.rename(temporario, path.join(pasta, nome));
}, cadeado.withPermits(1));
