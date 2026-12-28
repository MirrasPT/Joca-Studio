// JOCA: ROT — os ficheiros das rotinas em <casa>/rotinas/: um por rotina, as rotinas feitas já
// semeadas e os votos do resumo da manhã. Gravação com temporário + rename sob um cadeado do módulo.
import {
  JocaRoutineError,
  ScheduledTaskId as ScheduledTaskIdSchema,
  type ScheduledTaskId,
  ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as ServerConfig from "../../../config.ts";
import { jocaAssistantRoot } from "../JocaAssistant.ts";
import { JOCA_ROUTINE_STATE_MAX_BYTES, RotinaGuardada } from "./tipos.ts";

export const Semeadas = Schema.Struct({
  versao: Schema.Literal(1),
  // JOCA: TAREFAS — names, so one this version does not have is kept.
  semeadas: Schema.Array(Schema.String),
  /** The routines left in another assistant's folder went to their own. */
  modosRevistos: Schema.optional(Schema.Boolean),
  // JOCA: TAREFAS — why the task service seed did not finish, as the person was already told.
  sementeAvisada: Schema.optional(Schema.String),
});
export type Semeadas = typeof Semeadas.Type;

/**
 * What is still to go from asking for approval to full access; nothing left once it is empty. In a
 * file of its own: 1.1.3 rewrites `semeadas.json` without the fields it does not know.
 */
export const PorSubir = Schema.Struct({
  versao: Schema.Literal(1),
  chats: Schema.Array(ThreadId),
  tarefas: Schema.Array(ScheduledTaskIdSchema),
});
export type PorSubir = typeof PorSubir.Type;

export const Voto = Schema.Struct({
  categoria: Schema.String,
  texto: Schema.String,
  voto: Schema.Literals(["up", "down"]),
  em: Schema.String,
});
export type Voto = typeof Voto.Type;

export const Preferencias = Schema.Struct({
  versao: Schema.Literal(1),
  votos: Schema.Array(Voto),
});
export type Preferencias = typeof Preferencias.Type;

// One per process: several layer graphs may each build the services that write these files.
const cadeadoDasRotinas = Semaphore.makeUnsafe(1);

export const pastaDoJoca = Effect.fn("JocaRotinas.pastaDoJoca")(function* (
  ...partes: ReadonlyArray<string>
) {
  const config = yield* ServerConfig.ServerConfig;
  const path = yield* Path.Path;
  return path.join(jocaAssistantRoot(config.baseDir, path), ...partes);
});

/** Missing is None; a file that cannot be read or decoded is logged and treated as missing. */
export const lerJson = <A, I>(
  caminho: string,
  schema: Schema.Codec<A, I>,
): Effect.Effect<Option.Option<A>, never, FileSystem.FileSystem> =>
  FileSystem.FileSystem.pipe(
    Effect.flatMap((fileSystem) => fileSystem.readFileString(caminho)),
    Effect.asSome,
    Effect.catchIf(
      (error) => error._tag === "PlatformError" && error.reason._tag === "NotFound",
      () => Effect.succeedNone,
    ),
    Effect.flatMap((texto: Option.Option<string>) =>
      Option.isNone(texto)
        ? Effect.succeedNone
        : Schema.decodeEffect(Schema.fromJsonString(schema))(texto.value).pipe(Effect.asSome),
    ),
    Effect.catch((cause) =>
      Effect.logWarning("JOCA could not read a routine file; treating it as missing", {
        caminho,
        cause,
      }).pipe(Effect.as(Option.none<A>())),
    ),
  );

export const gravarJson = <A, I>(
  caminho: string,
  schema: Schema.Codec<A, I>,
  valor: A,
): Effect.Effect<void, JocaRoutineError, FileSystem.FileSystem | Path.Path> =>
  Effect.all([
    FileSystem.FileSystem,
    Path.Path,
    Schema.encodeEffect(Schema.fromJsonString(schema))(valor),
  ]).pipe(
    Effect.flatMap(([fileSystem, path, texto]) =>
      fileSystem
        .makeDirectory(path.dirname(caminho), { recursive: true })
        .pipe(
          Effect.andThen(fileSystem.writeFileString(`${caminho}.tmp`, texto)),
          Effect.andThen(fileSystem.rename(`${caminho}.tmp`, caminho)),
        ),
    ),
    Effect.mapError(
      () =>
        // oxlint-disable-next-line t3code/require-error-cause -- JOCA: wire error with no cause field; the detail says what failed
        new JocaRoutineError({
          reason: "io",
          detail: `Could not write ${caminho.split(/[\\/]/).slice(-2).join("/")}.`,
        }),
    ),
  );

/** UTF-8 bytes of the state as JSON. */
const bytesDoEstado = (estado: unknown): number =>
  new TextEncoder().encode(JSON.stringify(estado ?? null)).byteLength;

// JOCA: ROT-TAREFAS — the owner's scheduled tasks whose result JOCA reads and reports.
const RelatoriosAoJoca = Schema.Struct({
  versao: Schema.Literal(1),
  tarefas: Schema.Array(ScheduledTaskIdSchema),
});

const caminhoDosRelatorios = () => pastaDoJoca("rotinas", "relatorios-ao-joca.json");

export const lerRelatoriosAoJoca: Effect.Effect<
  ReadonlyArray<ScheduledTaskId>,
  never,
  ServerConfig.ServerConfig | Path.Path | FileSystem.FileSystem
> = caminhoDosRelatorios().pipe(
  Effect.flatMap((caminho) => lerJson(caminho, RelatoriosAoJoca)),
  Effect.map((lido) => (Option.isSome(lido) ? lido.value.tarefas : [])),
);

/** Turns one task on or off; `manter` drops ids of tasks that no longer exist. */
export const mudarRelatorioAoJoca = Effect.fn("JocaRotinas.mudarRelatorioAoJoca")(function* (
  id: ScheduledTaskId,
  on: boolean,
  manter: ReadonlySet<ScheduledTaskId>,
) {
  yield* cadeadoDasRotinas.withPermits(1)(
    Effect.gen(function* () {
      const atuais = yield* lerRelatoriosAoJoca;
      const outras = atuais.filter((tarefa) => tarefa !== id && manter.has(tarefa));
      yield* gravarJson(yield* caminhoDosRelatorios(), RelatoriosAoJoca, {
        versao: 1,
        tarefas: on ? [...outras, id] : outras,
      });
    }),
  );
});

// Windows refuses the `:` of a task id in a file name.
const caminhoDaRotina = (id: ScheduledTaskId) =>
  pastaDoJoca("rotinas", `${encodeURIComponent(id)}.json`);

/** The name a routine file had before, where the system allowed it. */
const caminhoAntigo = Effect.fnUntraced(function* (id: ScheduledTaskId) {
  const path = yield* Path.Path;
  return path.sep === "\\" || encodeURIComponent(id) === id
    ? null
    : yield* pastaDoJoca("rotinas", `${id}.json`);
});

const apagarNomeAntigo = Effect.fnUntraced(function* (id: ScheduledTaskId) {
  const antigo = yield* caminhoAntigo(id);
  if (antigo === null) return;
  const fileSystem = yield* FileSystem.FileSystem;
  yield* fileSystem.remove(antigo, { force: true });
});

const lerRotinaSemCadeado = Effect.fnUntraced(function* (id: ScheduledTaskId) {
  const atual = yield* lerJson(yield* caminhoDaRotina(id), RotinaGuardada);
  if (Option.isSome(atual)) return atual;
  const antigo = yield* caminhoAntigo(id);
  return antigo === null ? atual : yield* lerJson(antigo, RotinaGuardada);
});

const gravarRotinaSemCadeado = Effect.fn("JocaRotinas.gravarRotina")(function* (
  rotina: RotinaGuardada,
) {
  let guardar = rotina;
  const tamanho = bytesDoEstado(rotina.estado);
  if (tamanho > JOCA_ROUTINE_STATE_MAX_BYTES) {
    const anterior = yield* lerRotinaSemCadeado(rotina.id);
    yield* Effect.logWarning("JOCA routine state is over its limit; keeping the previous one", {
      routineId: rotina.id,
      bytes: tamanho,
    });
    guardar = { ...rotina, estado: Option.isSome(anterior) ? anterior.value.estado : null };
  }
  yield* gravarJson(yield* caminhoDaRotina(rotina.id), RotinaGuardada, guardar);
  yield* apagarNomeAntigo(rotina.id).pipe(Effect.ignore);
});

export const lerRotina = (id: ScheduledTaskId) =>
  cadeadoDasRotinas.withPermits(1)(lerRotinaSemCadeado(id));

export const gravarRotina = (rotina: RotinaGuardada) =>
  cadeadoDasRotinas.withPermits(1)(gravarRotinaSemCadeado(rotina));

/** Reads, changes and writes under one lock. `None` when the routine has no file. */
export const mudarRotina = Effect.fn("JocaRotinas.mudarRotina")(function* (
  id: ScheduledTaskId,
  mudar: (rotina: RotinaGuardada) => RotinaGuardada,
) {
  const atual = yield* lerRotinaSemCadeado(id);
  if (Option.isNone(atual)) return Option.none<RotinaGuardada>();
  const nova = mudar(atual.value);
  yield* gravarRotinaSemCadeado(nova);
  return Option.some(nova);
}, cadeadoDasRotinas.withPermits(1));

export const apagarRotina = Effect.fn("JocaRotinas.apagarRotina")(
  function* (id: ScheduledTaskId) {
    const fileSystem = yield* FileSystem.FileSystem;
    yield* fileSystem.remove(yield* caminhoDaRotina(id), { force: true });
    yield* apagarNomeAntigo(id);
  },
  (effect, id) =>
    effect.pipe(
      Effect.catch((cause) =>
        Effect.logWarning("JOCA could not delete a routine file", { routineId: id, cause }),
      ),
    ),
  cadeadoDasRotinas.withPermits(1),
);

/** Every readable routine file; unreadable ones are logged and left out. */
export const listarRotinas = cadeadoDasRotinas.withPermits(1)(
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const pasta = yield* pastaDoJoca("rotinas");
    const nomes = yield* fileSystem.readDirectory(pasta).pipe(
      Effect.catchIf(
        (error) => error.reason._tag === "NotFound",
        () => Effect.succeed([] as Array<string>),
      ),
      Effect.catch((cause) =>
        Effect.logWarning("JOCA could not list its routine files", { cause }).pipe(
          Effect.as([] as Array<string>),
        ),
      ),
    );
    const rotinas = new Map<ScheduledTaskId, RotinaGuardada>();
    for (const nome of nomes) {
      if (!nome.endsWith(".json") || nome === "semeadas.json" || nome === "preferencias.json") {
        continue;
      }
      const rotina = yield* lerJson(path.join(pasta, nome), RotinaGuardada);
      if (Option.isNone(rotina)) continue;
      const { id } = rotina.value;
      // The file under the new name wins over one left behind under the old.
      if (!rotinas.has(id) || nome === `${encodeURIComponent(id)}.json`) {
        rotinas.set(id, rotina.value);
      }
    }
    return [...rotinas.values()];
  }),
);

export const lerSemeadas = pastaDoJoca("rotinas", "semeadas.json").pipe(
  Effect.flatMap((caminho) => lerJson(caminho, Semeadas)),
  Effect.map(Option.getOrElse((): Semeadas => ({ versao: 1, semeadas: [] }))),
);

export const gravarSemeadas = (semeadas: Semeadas) =>
  pastaDoJoca("rotinas", "semeadas.json").pipe(
    Effect.flatMap((caminho) => gravarJson(caminho, Semeadas, semeadas)),
  );

const caminhoDoPorSubir = pastaDoJoca("acesso-total.json");

/** None: nothing on this machine went to full access yet. */
export const lerPorSubir = caminhoDoPorSubir.pipe(
  Effect.flatMap((caminho) => lerJson(caminho, PorSubir)),
);

export const gravarPorSubir = (porSubir: PorSubir) =>
  caminhoDoPorSubir.pipe(Effect.flatMap((caminho) => gravarJson(caminho, PorSubir, porSubir)));

/** Done, or decided by the person: the app does not change this one's mode again. */
export const jaNaoSobe = Effect.fn("JocaRotinas.jaNaoSobe")(function* (id: string) {
  const antes = Option.getOrNull(yield* lerPorSubir);
  if (antes === null) return;
  const chats = antes.chats.filter((outro) => outro !== id);
  const tarefas = antes.tarefas.filter((outra) => outra !== id);
  if (chats.length === antes.chats.length && tarefas.length === antes.tarefas.length) return;
  yield* gravarPorSubir({ ...antes, chats, tarefas });
}, cadeadoDasRotinas.withPermits(1));

export const lerPreferencias = pastaDoJoca("rotinas", "preferencias.json").pipe(
  Effect.flatMap((caminho) => lerJson(caminho, Preferencias)),
  Effect.map(Option.getOrElse((): Preferencias => ({ versao: 1, votos: [] }))),
);

export const gravarPreferencias = (preferencias: Preferencias) =>
  pastaDoJoca("rotinas", "preferencias.json").pipe(
    Effect.flatMap((caminho) => gravarJson(caminho, Preferencias, preferencias)),
  );
