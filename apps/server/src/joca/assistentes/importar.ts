import {
  AssistantId,
  CommandId,
  type JocaAssistantImportEndInput,
  type JocaAssistantImportStatus,
  JocaAssistantsError,
  JocaMemoryPending,
  type JocaMemoryScope,
  JocaProactivity,
  type Project,
  ProjectId,
  type ThreadId,
} from "@t3tools/contracts";
import { digest } from "@t3tools/shared/jocaMemoria";
import { temSegredo } from "@t3tools/shared/jocaSegredos";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import { isPlatformError } from "effect/PlatformError";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import * as ServerConfig from "../../config.ts";
import * as ThreadManagementService from "../../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../../project/ProjectService.ts";
import * as ScheduledTaskService from "../../scheduledTasks/ScheduledTaskService.ts";
import * as ServerSettings from "../../serverSettings.ts";
import { jocaViveNoutraMaquina } from "../assistente/casa.ts";
import { jocaAssistantRoot } from "../assistente/JocaAssistant.ts";
import { juntarEntradas, lerEntradas } from "../assistente/memoria/ficheiros.ts";
import * as JocaMemoria from "../assistente/memoria/JocaMemoria.ts";
import { Registo as RegistoDaMemoria, semTextos } from "../assistente/memoria/versoes.ts";
import { lerRegrasDoDisco, regraEfetiva } from "../assistente/reg/regras/regra.ts";
import { JOCA_REG_DIR } from "../assistente/reg/tipos.ts";
import { FICHEIRO_DOS_INTEIROS } from "../avisos/inteiros.ts";
import { chatPrincipalDoJoca } from "../assistente/rotinas/projeto.ts";
import { MARCA_DE_APAGADO } from "./apagar.ts";
import * as JocaGestao from "./gestao.ts";
import * as JocaAssistentes from "./JocaAssistentes.ts";

/**
 * JOCA was the only assistant, tied to its folder. The import gives it a row like any other and
 * moves nothing: folder, project and chat keep their ids and paths. Every step can run again.
 */
export class JocaImportacao extends Context.Service<
  JocaImportacao,
  {
    /** Runs what is missing. Never fails: the step it stopped at stays recorded, with the reason. */
    readonly importar: Effect.Effect<void>;
    /**
     * For an import that stopped: does it again against its first copy. Once the memory came in, it
     * only says what is missing from it.
     */
    readonly repetir: Effect.Effect<JocaAssistantImportStatus | null, JocaAssistantsError>;
    /** The person's answer to one that stopped. */
    readonly encerrar: (
      decision: JocaAssistantImportEndInput["decision"],
    ) => Effect.Effect<JocaAssistantImportStatus | null, JocaAssistantsError>;
  }
>()("t3/joca/assistentes/importar/JocaImportacao") {}

type Passo = JocaAssistantImportStatus["step"];
const SEGUINTE = {
  backup: "identity",
  identity: "memory",
  memory: "permissions",
  permissions: "routines",
  routines: "settings",
  settings: "verify",
  verify: "done",
} as const satisfies Record<Exclude<Passo, "done">, Passo>;

const PASTA_DAS_COPIAS = "joca-importacao";
const FICHEIRO_ANTES = "antes.json";
/** Up to here a chat with it would answer without what it knows. */
const ANTES_DA_MEMORIA: ReadonlySet<Passo> = new Set(["backup", "identity", "memory"]);
// Its row in `assistant_imports` when it failed before its project could be read.
const POR_ENCONTRAR = AssistantId.make("legacy-home");

const Antes = Schema.Struct({
  threadId: Schema.NullOr(Schema.String),
  messages: Schema.Int,
  tasks: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      enabled: Schema.Int,
      nextRunAt: Schema.NullOr(Schema.String),
      updatedAt: Schema.String,
    }),
  ),
});
const encodeAntes = Schema.encodeEffect(Schema.fromJsonString(Antes));
const decodeAntes = Schema.decodeUnknownEffect(Schema.fromJsonString(Antes));
const Guardado = Schema.fromJsonString(JocaAssistentes.ImportGuardado);
const encodeGuardado = Schema.encodeEffect(Guardado);
const decodeGuardado = Schema.decodeUnknownEffect(Guardado);
const encodeProactivity = Schema.encodeEffect(Schema.fromJsonString(JocaProactivity));
const decodeRegras = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({ regras: Schema.Unknown, atualizadoEm: Schema.NullOr(Schema.String) }),
  ),
);
const decodeRegistoDaMemoria = Schema.decodeUnknownOption(Schema.fromJsonString(RegistoDaMemoria));
const encodeRegistoDaMemoria = Schema.encodeEffect(Schema.fromJsonString(RegistoDaMemoria));
const Fila = Schema.fromJsonString(Schema.Array(JocaMemoryPending));
const decodeFila = Schema.decodeUnknownOption(Fila);
const encodeFila = Schema.encodeEffect(Fila);
const eErroDosAssistentes = Schema.is(JocaAssistantsError);

interface Registo {
  readonly id: AssistantId;
  readonly step: Passo;
  readonly copia: string;
}

interface Alvo {
  readonly id: AssistantId;
  readonly project: Project;
  readonly pasta: string;
  /** The folder the first step copied to. */
  readonly copia: string;
}

type Guardado = JocaAssistentes.ImportGuardado;
type Factos = NonNullable<Guardado["vieram"]>;

const semSegredosNosFactos = ({ global, propria }: Factos): Factos => ({
  global: global.filter((entrada) => !temSegredo(entrada)),
  propria: propria.filter((entrada) => !temSegredo(entrada)),
});

const naoBate = (detail: string) => new JocaAssistantsError({ reason: "conflict", detail });

/** What the person reads; the log keeps the cause. */
const porqueFalhou = (cause: { readonly _tag: string }) => {
  if (eErroDosAssistentes(cause)) return cause.detail;
  return isPlatformError(cause) &&
    (cause.reason._tag === "Busy" || cause.reason._tag === "PermissionDenied")
    ? "Another program is using its files, or this app may not read them."
    : "Something failed while bringing it in.";
};

export const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const config = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const random = yield* SecureRandom.SecureRandom;
  const projects = yield* ProjectService.ProjectService;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const tasks = yield* ScheduledTaskService.ScheduledTaskService;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const memoria = yield* JocaMemoria.JocaMemoria;
  const assistentes = yield* JocaAssistentes.JocaAssistentes;
  const gestao = yield* JocaGestao.JocaAssistentesGestao;
  const cadeado = yield* Semaphore.make(1);

  const casa = jocaAssistantRoot(config.baseDir, path);
  const copias = path.join(config.stateDir, PASTA_DAS_COPIAS);
  const agora = DateTime.now.pipe(Effect.map(DateTime.formatIso));

  const lerRegisto = sql<Registo>`
    SELECT assistant_id AS id, step, backup_dir AS copia FROM assistant_imports WHERE source = 'legacy-home'
  `.pipe(Effect.map((linhas) => Option.fromNullishOr(linhas[0])));

  const lerGuardado = sql<{ json: string | null }>`
    SELECT checks_json AS json FROM assistant_imports WHERE source = 'legacy-home'
  `.pipe(
    Effect.flatMap(([linha]) =>
      linha?.json == null ? Effect.succeed<Guardado>({}) : decodeGuardado(linha.json),
    ),
  );
  /** `undefined` takes a field out. */
  const guardar = Effect.fnUntraced(function* (mudanca: {
    readonly [K in keyof Guardado]?: Guardado[K] | undefined;
  }) {
    const json = yield* encodeGuardado({ ...(yield* lerGuardado), ...mudanca });
    yield* sql`UPDATE assistant_imports SET checks_json = ${json} WHERE source = 'legacy-home'`;
  });

  const lerAntes = (copia: string) =>
    fileSystem.readFileString(path.join(copia, FICHEIRO_ANTES)).pipe(Effect.flatMap(decodeAntes));
  /** Its last file is there and reads. */
  const inteira = (copia: string) =>
    lerAntes(copia).pipe(
      Effect.as(true),
      Effect.orElseSucceed(() => false),
    );

  const lerMemoria = (ficheiro: string) =>
    fileSystem.readFileString(ficheiro).pipe(
      Effect.map(lerEntradas),
      Effect.catchIf(
        (error) => error.reason._tag === "NotFound",
        () => Effect.succeed<ReadonlyArray<string>>([]),
      ),
    );

  const viveNoutra = jocaViveNoutraMaquina.pipe(
    Effect.provideService(ServerConfig.ServerConfig, config),
    Effect.provideService(Path.Path, path),
    Effect.provideService(FileSystem.FileSystem, fileSystem),
  );

  /** Puts back a folder that was removed since it was copied. False without a whole copy. */
  const reporPasta = Effect.fn("JocaImportacao.reporPasta")(function* ({ step, copia }: Registo) {
    const origem = path.join(copia, "joca");
    if (!(yield* inteira(copia)) || !(yield* fileSystem.exists(origem))) return false;
    const nova = `${casa}.a-repor`;
    yield* fileSystem.remove(nova, { recursive: true, force: true });
    // With their dates: a `dono.md` dated today would pass for newer than the memory.
    yield* fileSystem.copy(origem, nova, { preserveTimestamps: true });
    if (!ANTES_DA_MEMORIA.has(step)) {
      // The copy's memory is older than what the person did since: the check asks before it returns.
      const memorias = path.join(nova, "memoria");
      yield* fileSystem.remove(path.join(memorias, "notas.md"), { force: true });
      yield* fileSystem.remove(path.join(memorias, "dono.md"), { force: true });
      const global = path.join(config.baseDir, "memoria", "global.md");
      if ((yield* fileSystem.exists(global)) && (yield* fileSystem.exists(memorias))) {
        yield* fileSystem.copyFile(global, path.join(memorias, "dono.md"));
      }
    }
    yield* fileSystem.rename(nova, casa);
    yield* Effect.logInfo("JOCA's folder was put back from its copy", { copia });
    return true;
  });

  const procurar = Effect.fnUntraced(function* (emCurso: boolean) {
    if (yield* fileSystem.exists(path.join(casa, MARCA_DE_APAGADO))) return Option.none<Project>();
    if (yield* viveNoutra) return Option.none<Project>();
    const existente = yield* projects.getByWorkspaceRoot(casa);
    if (Option.isSome(existente)) return existente;
    // Its project was removed, but what it knows about the person is still in the folder.
    const sabidas = yield* Effect.forEach(["dono.md", "notas.md"], (nome) =>
      lerMemoria(path.join(casa, "memoria", nome)),
    );
    if (!emCurso && sabidas.flat().length === 0) return Option.none<Project>();
    const id = yield* random.uuidV4();
    const { project } = yield* projects.bootstrap({
      commandId: CommandId.make(`joca-import-project:${id}`),
      projectId: ProjectId.make(id),
      title: "JOCA",
      workspaceRoot: casa,
    });
    return Option.some(project);
  });

  const contarMensagens = (threadId: string) =>
    sql<{ total: number }>`
      SELECT COUNT(*) AS total FROM orchestration_v2_projection_messages WHERE thread_id = ${threadId}
    `.pipe(Effect.map(([linha]) => linha?.total ?? 0));

  const lerTarefas = (quais: Statement.Fragment) =>
    sql<(typeof Antes.Type)["tasks"][number] & { readonly assistantId: string | null }>`
      SELECT task_id AS id, enabled, next_run_at AS "nextRunAt", updated_at AS "updatedAt",
        assistant_id AS "assistantId"
      FROM scheduled_tasks WHERE ${quais} ORDER BY task_id
    `;

  /** They hold the memory in the clear, so only the first whole one and this one stay. */
  const limparCopias = Effect.fnUntraced(
    function* (atual: string) {
      const nomes = (yield* fileSystem.readDirectory(copias))
        .filter((nome) => /^\d{4}-\d\d-\d\dT/u.test(nome))
        .sort();
      const inteiras = yield* Effect.filter(nomes, (nome) => inteira(path.join(copias, nome)));
      yield* Effect.forEach(
        nomes.filter((nome) => nome !== inteiras[0] && nome !== atual),
        (nome) => fileSystem.remove(path.join(copias, nome), { recursive: true }),
        { discard: true },
      );
    },
    Effect.catch((cause) =>
      Effect.logWarning("Could not remove older copies of the import", { cause }),
    ),
  );

  /**
   * In place of a file of a copy, with its dates: a `dono.md` dated today would pass for newer. Written
   * next to it first, so a full disk leaves the one that was there.
   */
  const reescrever = Effect.fnUntraced(function* (ficheiro: string, conteudo: string) {
    const { atime, mtime } = yield* fileSystem.stat(ficheiro);
    const novo = `${ficheiro}.tmp`;
    yield* Effect.gen(function* () {
      yield* fileSystem.writeFileString(novo, conteudo, { mode: 0o600 });
      if (Option.isSome(mtime)) {
        const lido = Option.getOrElse(atime, () => mtime.value);
        yield* fileSystem.utimes(novo, lido, mtime.value);
      }
      yield* fileSystem.rename(novo, ficheiro);
    }).pipe(Effect.onError(() => Effect.ignore(fileSystem.remove(novo, { force: true }))));
  });

  /**
   * The copies of JOCA's folder hold its memory in the clear. Once the memory came in, a password
   * lives in one place only: in the memory, or before the person among the facts left out. It leaves
   * the copies after it is in one of them.
   */
  const limparSegredosDasCopias = Effect.gen(function* () {
    const registo = yield* lerRegisto;
    if (Option.isNone(registo)) return;
    const { id, step } = registo.value;
    const passou = !ANTES_DA_MEMORIA.has(step);
    const { vieram, emFalta } = yield* lerGuardado;
    // What the person is still asked about stays until they answer.
    const acabou = step === "done";
    const porDecidir = new Set(
      acabou ? [] : [...(emFalta?.global ?? []), ...(emFalta?.propria ?? [])],
    );
    const global: JocaMemoryScope = { type: "global" };
    const propria: JocaMemoryScope = { type: "assistant", assistantId: id };
    const largados = new Set<string>();
    for (const scope of [global, propria]) {
      // One that cannot be read never stops the rest, and before it came in there may be none.
      const dela = yield* memoria.destruidos(scope).pipe(Effect.orElseSucceed(() => []));
      for (const um of dela) largados.add(um);
    }
    // Until the memory came in, only what the person destroyed meanwhile.
    const sai = (texto: string) =>
      largados.has(digest(texto)) || (passou && temSegredo(texto) && !porDecidir.has(texto));
    const perguntar = (scope: JocaMemoryScope, textos: ReadonlyArray<string>) => {
      const quais = textos.filter(sai);
      if (quais.length === 0) return Effect.void;
      return memoria.perguntar(scope, quais).pipe(
        // Ended before there was an assistant: its notes are the person's to answer all the same.
        Effect.catchIf(
          (error) => error.reason === "invalid" && scope.type === "assistant",
          () => memoria.perguntar(global, quais),
        ),
      );
    };

    // The old folder's own copy of the global memory is only rewritten when the memory changes.
    const dono = path.join(casa, "memoria", "dono.md");
    const doDono = yield* lerMemoria(dono);
    // A global memory that cannot be read never stops the rest.
    const naGlobal = yield* Effect.option(
      lerMemoria(path.join(config.baseDir, "memoria", "global.md")),
    );
    const aMais = Option.match(naGlobal, {
      onNone: (): ReadonlyArray<string> => [],
      onSome: (tem) => doDono.filter((entrada) => sai(entrada) && !tem.includes(entrada)),
    });
    if (aMais.length > 0) {
      yield* perguntar(global, aMais);
      yield* reescrever(dono, juntarEntradas(doDono.filter((um) => !aMais.includes(um))));
    }

    const nomes = (yield* fileSystem.exists(copias)) ? yield* fileSystem.readDirectory(copias) : [];
    for (const nome of nomes) {
      const pasta = path.join(copias, nome, "joca", "memoria");
      if (!(yield* fileSystem.exists(pasta))) continue;
      for (const ficheiro of yield* fileSystem.readDirectory(pasta)) {
        const caminho = path.join(pasta, ficheiro);
        const scope = ficheiro.includes("notas.md") ? propria : global;
        if (ficheiro.endsWith(".tmp")) {
          yield* fileSystem.remove(caminho, { force: true });
        } else if (ficheiro.endsWith(".md")) {
          const entradas = yield* lerMemoria(caminho);
          const ficam = entradas.filter((entrada) => !sai(entrada));
          if (ficam.length === entradas.length) continue;
          yield* perguntar(scope, entradas);
          yield* reescrever(caminho, juntarEntradas(ficam));
        } else if (ficheiro.endsWith(".versoes.json")) {
          const lido = decodeRegistoDaMemoria(yield* fileSystem.readFileString(caminho));
          if (Option.isNone(lido)) continue;
          const limpo = semTextos(lido.value, sai);
          if (limpo === lido.value) continue;
          yield* perguntar(scope, [
            ...lido.value.facts.flatMap(({ text }) => text ?? []),
            ...lido.value.anteriores.flatMap(({ entries }) => entries),
            ...lido.value.aside.map(({ text }) => text),
          ]);
          yield* reescrever(caminho, yield* encodeRegistoDaMemoria(limpo));
        } else if (ficheiro === "pendentes.json") {
          const lida = decodeFila(yield* fileSystem.readFileString(caminho));
          if (Option.isNone(lida)) continue;
          // Copies of proposals: the ones that still wait are in the memory's own queue.
          const ficam = lida.value.filter(
            ({ entry, content }) => !sai(entry) && !sai(content ?? ""),
          );
          if (ficam.length < lida.value.length) {
            yield* reescrever(caminho, yield* encodeFila(ficam));
          }
        }
      }
    }
    // What came only serves to count; what is missing waits for an answer until the import is over.
    const limpar = {
      ...(passou && vieram !== undefined ? { vieram } : {}),
      ...(acabou && emFalta !== undefined ? { emFalta } : {}),
    };
    const listas = Object.values(limpar);
    if (!listas.some((factos) => [...factos.global, ...factos.propria].some(temSegredo))) return;
    for (const factos of listas) {
      yield* perguntar(global, factos.global);
      yield* perguntar(propria, factos.propria);
    }
    yield* guardar(
      Object.fromEntries(
        Object.entries(limpar).map(([nome, factos]) => [nome, semSegredosNosFactos(factos)]),
      ),
    );
  }).pipe(
    Effect.catch((cause) =>
      Effect.logWarning("The import's copies were not cleaned of secrets", { cause }),
    ),
  );

  const copiar = Effect.fn("JocaImportacao.copiar")(function* ({ project, pasta, copia }: Alvo) {
    const daPasta = path.join(copia, "joca");
    yield* fileSystem.makeDirectory(daPasta, { recursive: true, mode: 0o700 });
    const textos = (yield* fileSystem.readDirectory(pasta)).filter((nome) => nome.endsWith(".md"));
    // Not what waits for an answer: its whole text stays only where it can be forgotten.
    const reg = path.join(config.stateDir, JOCA_REG_DIR);
    const doReg = (yield* fileSystem.exists(reg)) ? yield* fileSystem.readDirectory(reg) : [];
    const pares = [
      ...["memoria", "rotinas", ...textos].map((nome) => [pasta, daPasta, nome] as const),
      ...doReg
        .filter((nome) => !nome.startsWith(FICHEIRO_DOS_INTEIROS))
        .map((nome) => [reg, path.join(copia, JOCA_REG_DIR), nome] as const),
      [config.stateDir, copia, "joca-chefe"] as const,
    ];
    yield* Effect.forEach(
      pares,
      Effect.fnUntraced(function* ([de, para, nome]) {
        const origem = path.join(de, nome);
        if (!(yield* fileSystem.exists(origem))) return;
        yield* fileSystem.copy(origem, path.join(para, nome), {
          overwrite: true,
          preserveTimestamps: true,
        });
      }),
      { discard: true },
    );
    yield* tasks.adoptFolderTasks(project.id);
    const { threads: shells } = yield* threads.getShellSnapshot({ projectId: project.id });
    const threadId = chatPrincipalDoJoca(shells)?.id ?? null;
    const antes = yield* encodeAntes({
      threadId,
      messages: threadId === null ? 0 : yield* contarMensagens(threadId),
      tasks: (yield* lerTarefas(sql`project_id = ${project.id}`)).map(
        ({ assistantId: _, ...tarefa }) => tarefa,
      ),
    });
    // Last and whole, or not at all: with it the copy counts as done.
    const ficheiro = path.join(copia, FICHEIRO_ANTES);
    yield* fileSystem.writeFileString(`${ficheiro}.tmp`, antes, { mode: 0o600 });
    yield* fileSystem.rename(`${ficheiro}.tmp`, ficheiro);
    yield* limparCopias(path.basename(copia));
  });

  const identificar = Effect.fn("JocaImportacao.identificar")(function* (alvo: Alvo) {
    const { id, project, pasta } = alvo;
    const nome = project.title.trim().slice(0, 60).trim() || "JOCA";
    const threadId: ThreadId = yield* gestao.chatDoProjeto(project.id, nome);
    yield* sql`
      INSERT INTO assistants (
        assistant_id, name, state, origin, workspace_root, project_id, main_thread_id, image_json,
        created_at, updated_at
      ) VALUES (
        ${id}, ${nome}, 'ready', 'legacy', ${pasta}, ${project.id}, ${threadId},
        '{"kind":"builtin","name":"eye"}', ${project.createdAt}, ${yield* agora}
      ) ON CONFLICT DO NOTHING
    `;
  });

  /** Rules the person never touched bring nothing: sending, publishing and deleting now ask. */
  const regrasEscolhidas = Effect.gen(function* () {
    const ficheiro = path.join(config.stateDir, JOCA_REG_DIR, "regras.json");
    if (!(yield* fileSystem.exists(ficheiro))) return [];
    const lidas = decodeRegras(yield* fileSystem.readFileString(ficheiro));
    if (Option.isNone(lidas) || lidas.value.atualizadoEm === null) return [];
    const regras = lerRegrasDoDisco(lidas.value);
    return (["send", "publish", "delete", "pay", "buy"] as const).flatMap((capability) => {
      const regra = regraEfetiva(regras, capability);
      return regra === "ask"
        ? []
        : [{ capability, effect: regra === "allow" ? ("allow" as const) : ("deny" as const) }];
    });
  });

  const permitir = Effect.fn("JocaImportacao.permitir")(function* ({ id }: Alvo) {
    const quando = yield* agora;
    // The accounts it already used, one by one: `access` to `*` would be to the vault as well.
    const contas = (yield* serverSettings.getSettings).jocaApiKeys.map((conta) => ({
      linha: `access:${conta.id}`,
      capability: "access" as const,
      target: `connection:${conta.id}`,
      effect: "allow" as const,
    }));
    const regras = (yield* regrasEscolhidas).map((regra) => ({
      ...regra,
      linha: regra.capability,
      target: "*",
    }));
    yield* Effect.forEach(
      [...contas, ...regras],
      ({ linha, capability, target, effect }) =>
        // The id says which import row it is, so one the person took back does not return.
        sql`
          INSERT INTO assistant_permissions (
            permission_id, assistant_id, capability, target, effect, source, granted_by, granted_at
          ) VALUES (
            ${`legacy:${id}:${linha}`}, ${id}, ${capability}, ${target}, ${effect}, 'legacy', 'import',
            ${quando}
          ) ON CONFLICT DO NOTHING
        `,
      { discard: true },
    );
  });

  const ligarRotinas = ({ id, project }: Alvo) => sql`
    UPDATE scheduled_tasks SET
      assistant_id = ${id},
      assistant_delivery = COALESCE(assistant_delivery, CASE
        WHEN thread_id = (SELECT main_thread_id FROM assistants WHERE assistant_id = ${id})
        THEN 'message' ELSE 'bot' END)
    WHERE project_id = ${project.id} AND assistant_id IS NULL
  `;

  const trazerDefinicoes = Effect.fn("JocaImportacao.trazerDefinicoes")(function* ({ id }: Alvo) {
    const { jocaProactivity: antiga } = yield* serverSettings.getSettings;
    // This switch was born off and kept the first time any other one changed: nobody chose it.
    const jocaProactivity = { ...antiga, wakeOnRoutines: true };
    if (!antiga.wakeOnRoutines) yield* serverSettings.updateSettings({ jocaProactivity });
    yield* sql`
      UPDATE assistants SET proactivity_json = ${yield* encodeProactivity(jocaProactivity)}
      WHERE assistant_id = ${id} AND proactivity_json IS NULL
    `;
  });

  /** What the first copy remembers, and what of it the memory has now. */
  const compararMemoria = Effect.fnUntraced(function* ({ id, pasta, copia }: Alvo) {
    const comparar = Effect.fnUntraced(function* (
      scope: JocaMemoryScope,
      nome: string,
      agora: string,
    ) {
      const antes = yield* lerMemoria(path.join(copia, "joca", "memoria", nome));
      const atuais = new Set(yield* lerMemoria(agora));
      // No loss either: what the person deleted or changed since, and what did not fit and waits
      // for them on the memory page.
      const { previous, replaced } = yield* memoria.historico(scope);
      const { left = [] } = yield* memoria.lerAmbito(scope);
      const destruidos = yield* memoria.destruidos(scope);
      const guardadas = new Set([
        ...[...previous, ...replaced].flatMap(({ entries }) => entries),
        ...left.map(({ text }) => text),
      ]);
      return {
        total: antes.length,
        tem: antes.filter((entrada) => atuais.has(entrada)),
        falta: antes.filter(
          (entrada) =>
            !atuais.has(entrada) && !guardadas.has(entrada) && !destruidos.has(digest(entrada)),
        ),
      };
    });
    const global = yield* comparar(
      { type: "global" },
      "dono.md",
      path.join(config.baseDir, "memoria", "global.md"),
    );
    const propria = yield* comparar(
      { type: "assistant", assistantId: id },
      "notas.md",
      path.join(pasta, "memoria", "notas.md"),
    );
    return {
      total: global.total + propria.total,
      tem: { global: global.tem, propria: propria.tem } satisfies Factos,
      falta: { global: global.falta, propria: propria.falta } satisfies Factos,
    };
  });

  const juntarFactos = Effect.fnUntraced(function* (id: AssistantId, factos: Factos) {
    const juntar = (scope: JocaMemoryScope, falta: ReadonlyArray<string>) =>
      falta.length === 0
        ? Effect.void
        : memoria
            .aplicar({
              scope,
              operations: falta.map((content) => ({ action: "add" as const, content })),
              origem: "owner",
            })
            .pipe(
              Effect.catchIf(
                (error) => error.reason === "full",
                () =>
                  naoBate(
                    `${falta.length} memories did not fit. Delete some of its memories and check again.`,
                  ),
              ),
            );
    yield* juntar({ type: "global" }, factos.global);
    yield* juntar({ type: "assistant", assistantId: id }, factos.propria);
  });

  const trazerMemoria = Effect.fn("JocaImportacao.trazerMemoria")(function* (alvo: Alvo) {
    const { vieram: anterior } = yield* lerGuardado;
    const vieram = anterior ?? { global: [], propria: [] };
    // From here on a run of this step is another try, also after the app stopped half way.
    if (anterior === undefined) yield* guardar({ vieram });
    const anotar = Effect.gen(function* () {
      const { tem } = yield* compararMemoria(alvo);
      yield* guardar({
        vieram: {
          global: [...new Set([...vieram.global, ...tem.global])],
          propria: [...new Set([...vieram.propria, ...tem.propria])],
        },
      });
    });
    yield* Effect.gen(function* () {
      yield* memoria.adotarDoDono(path.join(alvo.pasta, "memoria"), anterior?.global);
      const { falta } = yield* compararMemoria(alvo);
      yield* juntarFactos(alvo.id, {
        global: falta.global.filter((entrada) => !vieram.global.includes(entrada)),
        propria: falta.propria.filter((entrada) => !vieram.propria.includes(entrada)),
      });
    }).pipe(
      // The person may delete some of them before the next try, to make room or not.
      Effect.tapError(() => Effect.ignore(anotar, { log: true })),
    );
    yield* anotar;
  });

  /** Whether it is over. When it is not and nothing failed, the person has something to answer. */
  const verificar = Effect.fn("JocaImportacao.verificar")(function* (alvo: Alvo) {
    const { id, copia } = alvo;
    const antes = yield* lerAntes(copia);
    const { mainThreadId } = yield* assistentes.obter(id);
    const messages = mainThreadId === null ? 0 : yield* contarMensagens(mainThreadId);
    const { total, falta } = yield* compararMemoria(alvo);
    const perdidas = falta.global.length + falta.propria.length;
    yield* guardar({
      messages,
      memories: total,
      routines: antes.tasks.length,
      emFalta: perdidas === 0 ? undefined : falta,
      vieram: undefined,
    });

    const [chat] = yield* sql<{ deletedAt: string | null }>`
      SELECT deleted_at AS "deletedAt" FROM orchestration_v2_projection_threads
      WHERE thread_id = ${antes.threadId}
    `;
    if (antes.threadId !== null && chat === undefined) {
      return yield* naoBate("Its chat from before is missing.");
    }
    // One the person deleted since is not a loss, and opening the assistant made another.
    if (chat?.deletedAt === null) {
      if (mainThreadId !== antes.threadId) {
        return yield* naoBate("The permanent chat is not the one it was.");
      }
      if (messages < antes.messages) {
        return yield* naoBate(`The chat has ${messages} messages; it had ${antes.messages}.`);
      }
    }
    const tarefas = new Map(
      (yield* lerTarefas(
        sql.in(
          "task_id",
          antes.tasks.map((tarefa) => tarefa.id),
        ),
      )).map((tarefa) => [tarefa.id, tarefa]),
    );
    const mudadas = antes.tasks.filter((anterior) => {
      const tarefa = tarefas.get(anterior.id);
      // Nothing here deletes a routine, so the person did.
      if (tarefa === undefined) return false;
      if (tarefa.assistantId === null) return true;
      // It ran, was edited or was given to another assistant since.
      if (tarefa.updatedAt !== anterior.updatedAt) return false;
      return (
        tarefa.assistantId !== id ||
        tarefa.enabled !== anterior.enabled ||
        tarefa.nextRunAt !== anterior.nextRunAt
      );
    });
    if (mudadas.length > 0) {
      return yield* naoBate(`${mudadas.length} routines are not as they were.`);
    }
    return perdidas === 0;
  });

  const correrPasso = (passo: Exclude<Passo, "verify" | "done">, alvo: Alvo) => {
    switch (passo) {
      case "backup":
        return copiar(alvo);
      case "identity":
        return identificar(alvo);
      case "memory":
        return trazerMemoria(alvo);
      case "permissions":
        return permitir(alvo);
      case "routines":
        return ligarRotinas(alvo);
      case "settings":
        return trazerDefinicoes(alvo);
    }
  };

  const pastaDaCopia = (quando: string) =>
    path.join(copias, quando.replaceAll(":", "-").slice(0, 23));

  /** Also where it failed before there was a row: otherwise nobody would hear of it. */
  const guardarErro = Effect.fnUntraced(function* (detail: string) {
    const quando = yield* agora;
    // Read from the database, for a folder that cannot be: its chat then waits and its project stays.
    const [projeto] = yield* sql<{ id: ProjectId }>`
      SELECT project_id AS id FROM projection_projects
      WHERE workspace_root = ${casa} AND deleted_at IS NULL
    `;
    const id = projeto === undefined ? POR_ENCONTRAR : AssistantId.make(projeto.id);
    yield* sql`
      INSERT INTO assistant_imports (
        source, assistant_id, step, backup_dir, error, started_at, updated_at
      ) VALUES (
        'legacy-home', ${id}, 'backup', ${pastaDaCopia(quando)}, ${detail}, ${quando}, ${quando}
      )
      ON CONFLICT (source) DO UPDATE SET error = excluded.error, updated_at = excluded.updated_at,
        assistant_id = CASE WHEN assistant_id = ${POR_ENCONTRAR}
          THEN excluded.assistant_id ELSE assistant_id END
    `;
  });

  const continuar = Effect.fn("JocaImportacao.continuar")(function* () {
    const registo = yield* lerRegisto;
    if (Option.isSome(registo) && registo.value.step === "done") return;
    if (!(yield* fileSystem.exists(casa))) {
      if (Option.isNone(registo)) return;
      if ((yield* viveNoutra) || !(yield* reporPasta(registo.value))) {
        yield* guardar({ semPasta: true });
        return yield* guardarErro("Its folder was not found.");
      }
    }
    const projeto = yield* procurar(Option.isSome(registo) && registo.value.id !== POR_ENCONTRAR);
    if (Option.isNone(projeto)) {
      // It was deleted, lives on another machine or knew nothing: there is nothing to bring in.
      yield* sql`
        DELETE FROM assistant_imports
        WHERE NOT EXISTS (SELECT 1 FROM assistants AS a WHERE a.assistant_id = assistant_imports.assistant_id)
      `;
      return;
    }
    const project = projeto.value;
    // The project's id, so chats and bots that name this assistant still do if it comes in again.
    const id = Option.match(yield* assistentes.importado, {
      onNone: () => AssistantId.make(project.id),
      onSome: (importado) => importado.id,
    });
    const quando = yield* agora;
    const copia = Option.match(registo, {
      onNone: () => pastaDaCopia(quando),
      onSome: (lido) => lido.copia,
    });
    if (Option.isNone(registo)) {
      yield* sql`
        INSERT INTO assistant_imports (
          source, assistant_id, step, backup_dir, started_at, updated_at
        ) VALUES ('legacy-home', ${id}, 'backup', ${copia}, ${quando}, ${quando})
      `;
    } else {
      yield* sql`UPDATE assistant_imports SET assistant_id = ${id} WHERE source = 'legacy-home'`;
      yield* guardar({ semPasta: undefined });
    }
    const alvo: Alvo = { id, project, pasta: project.workspaceRoot, copia };
    let passo: Passo = Option.match(registo, {
      onNone: (): Passo => "backup",
      onSome: (lido) => lido.step,
    });
    while (passo !== "done") {
      if (passo === "verify") {
        const acabou = yield* verificar(alvo);
        if (!acabou) {
          yield* sql`
            UPDATE assistant_imports SET error = NULL, updated_at = ${yield* agora}
            WHERE source = 'legacy-home'
          `;
          return;
        }
      } else {
        yield* correrPasso(passo, alvo);
      }
      passo = SEGUINTE[passo];
      const feito = yield* agora;
      yield* sql`
        UPDATE assistant_imports SET step = ${passo}, error = NULL, updated_at = ${feito},
          finished_at = ${passo === "done" ? feito : null}
        WHERE source = 'legacy-home'
      `;
    }
    yield* Effect.logInfo("The assistant from before assistants was brought in", { id, copia });
  });

  const importarSemCadeado = continuar().pipe(
    Effect.tapError((cause) => Effect.logError("Could not finish bringing JOCA in", { cause })),
    Effect.catch((cause) => guardarErro(porqueFalhou(cause))),
    Effect.ignoreCause({ log: true }),
    Effect.andThen(limparSegredosDasCopias),
    Effect.andThen(assistentes.publicarMudanca),
  );

  /** Keeps the errors the person can act on. */
  const falhou = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.tapError((cause) =>
        eErroDosAssistentes(cause)
          ? Effect.void
          : Effect.logError("Could not change the import", { cause }),
      ),
      Effect.mapError((cause) =>
        eErroDosAssistentes(cause)
          ? cause
          : new JocaAssistantsError({ reason: "io", detail: "Could not change the import." }),
      ),
    );

  const recomecar = Effect.gen(function* () {
    const registo = yield* lerRegisto;
    if (Option.isNone(registo) || registo.value.step === "done") return;
    const { step, copia } = registo.value;
    // Past the memory it never goes back to it: what is missing since is the person's to answer.
    const passo: Passo = !ANTES_DA_MEMORIA.has(step)
      ? "permissions"
      : (yield* inteira(copia))
        ? "identity"
        : "backup";
    yield* sql`UPDATE assistant_imports SET step = ${passo} WHERE source = 'legacy-home'`;
  });

  const repetir = recomecar.pipe(
    falhou,
    Effect.andThen(importarSemCadeado),
    Effect.andThen(assistentes.importacao),
    cadeado.withPermits(1),
    Effect.withSpan("JocaImportacao.repetir"),
  );

  const encerrar: JocaImportacao["Service"]["encerrar"] = Effect.fn("JocaImportacao.encerrar")(
    function* (decision) {
      const estado = yield* assistentes.importacao;
      const pode =
        estado !== null &&
        (decision === "bring"
          ? estado.canEnd === "accept" && estado.missingMemories !== undefined
          : estado.canEnd === decision) &&
        // Its folder came back since: then there is something to bring in after all.
        (decision !== "leave" || !(yield* fileSystem.exists(casa)));
      if (!pode) return yield* naoBate("This changed in the meantime. Look at it again.");
      if (decision === "bring") {
        const { emFalta } = yield* lerGuardado;
        if (emFalta !== undefined) {
          yield* juntarFactos(estado.assistantId, emFalta).pipe(
            // Half may have gone in: what did no longer counts as missing.
            Effect.tapError(() =>
              Effect.gen(function* () {
                const global = yield* lerMemoria(path.join(config.baseDir, "memoria", "global.md"));
                const propria = yield* lerMemoria(path.join(casa, "memoria", "notas.md"));
                yield* guardar({
                  emFalta: {
                    global: emFalta.global.filter((entrada) => !global.includes(entrada)),
                    propria: emFalta.propria.filter((entrada) => !propria.includes(entrada)),
                  },
                });
                yield* assistentes.publicarMudanca;
              }).pipe(Effect.ignore({ log: true })),
            ),
          );
        }
        yield* importarSemCadeado;
      } else {
        // The counts go too: they would say that everything came.
        const quando = yield* agora;
        yield* sql`
          UPDATE assistant_imports SET step = 'done', error = NULL, checks_json = NULL,
            updated_at = ${quando}, finished_at = ${quando}
          WHERE source = 'legacy-home'
        `;
        yield* limparSegredosDasCopias;
        yield* assistentes.publicarMudanca;
      }
      return yield* assistentes.importacao;
    },
    falhou,
    cadeado.withPermits(1),
  );

  return JocaImportacao.of({
    importar: memoria.limparSegredos.pipe(
      Effect.andThen(importarSemCadeado),
      cadeado.withPermits(1),
      Effect.withSpan("JocaImportacao.importar"),
    ),
    repetir,
    encerrar,
  });
});

export const layer = Layer.effect(JocaImportacao, make).pipe(
  Layer.provide([JocaMemoria.layer, JocaAssistentes.layer, JocaGestao.layer]),
);

/** Built before the workers that act on assistants, so none sees JOCA half brought in. */
export const layerAntesDosMotores = Layer.effectDiscard(
  Effect.flatMap(JocaImportacao, (importacao) => importacao.importar),
).pipe(Layer.provide(layer));
