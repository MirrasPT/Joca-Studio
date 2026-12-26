// JOCA: MEM — a memória em três âmbitos, cada um um ficheiro com teto: a global e a de cada projeto em
// <pasta de dados>/memoria/, a própria de cada assistente na secretária dele. Mais a fila de aprovação e
// o estado de entrega por chat. Ideia do Hermes Agent (Nous Research, MIT), reimplementada.
import {
  type AssistantId,
  isListedThreadLineage,
  JOCA_MEMORY_LIMITS,
  JOCA_OFFICE_MAX_LENGTH,
  type JocaMemoryApplyInput,
  JocaMemoryChange,
  type JocaMemoryDecideInput,
  type JocaMemoryDropLeftInput,
  JocaMemoryError,
  type JocaMemoryFile,
  type JocaMemoryFolderResult,
  type JocaMemoryFolder,
  type JocaMemoryFolderSetInput,
  type JocaMemoryFolderSettleInput,
  type JocaMemoryHistory,
  JocaMemoryPending,
  type JocaMemoryRestoreInput,
  JocaMemoryReview,
  type JocaMemoryScope,
  type JocaMemoryScopedApplyInput,
  type JocaMemorySnapshot,
  type JocaMemorySyncReadInput,
  type JocaMemorySyncReadResult,
  type JocaMemorySyncWriteInput,
  type JocaMemorySyncWriteResult,
  type JocaMemoryWaitingResult,
  JocaOfficeError,
  type JocaOfficeSnapshot,
  type JocaOfficeWriteInput,
  type OrchestrationV2AppThreadLineage,
  ProjectId,
  RunId,
  ThreadId,
  jocaPersonSettings,
} from "@t3tools/contracts";
import { destroyedTexts, digest, memoryStateId } from "@t3tools/shared/jocaMemoria";
import { temSegredo } from "@t3tools/shared/jocaSegredos";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as ServerConfig from "../../../config.ts";
import * as ProjectionStore from "../../../orchestration-v2/ProjectionStore.ts";
import * as ProjectService from "../../../project/ProjectService.ts";
// JOCA: PROATIVIDADE
import * as ServerSettings from "../../../serverSettings.ts";
import { type AutoridadeDoFio, SEM_AUTORIDADE } from "../../assistentes/autoridade.ts";
import * as JocaAssistentes from "../../assistentes/JocaAssistentes.ts";
import * as JocaSkills from "../../assistentes/skills.ts";
import {
  atualizadoEm,
  gravarNoEscritorio,
  lerEscritorio,
  montarBlocoEscritorio,
  paraContrato,
} from "../escritorio.ts";
import { PASTA_DOS_APAGADOS, PASTA_DOS_ASSISTENTES } from "../../assistentes/criar.ts";
import { jocaAssistantRoot } from "../JocaAssistant.ts";
import { type ENormal, verEntrada } from "./ameacas.ts";
import {
  blocoDaConfiguracao,
  blocoDaProatividade,
  blocoDasSkills,
  diaLocal,
  montarBloco,
  porConfigurar,
  precisaDeEntrega,
  preferenciasPorPreencher,
  type SessaoDoAgente,
} from "./bloco.ts";
import { perfilDaPasta } from "../perfil.ts";
import {
  alvoDe,
  aplicarLote,
  comprimento,
  juntarEntradas,
  lerEntradas,
  ocupacao,
  type Origem,
} from "./ficheiros.ts";
import * as Pasta from "./pasta.ts";
import {
  operacaoAprovada,
  type Proposta,
  proporPendentes,
  semSegredosNaFila,
  tirarPendente,
} from "./pendentes.ts";
import {
  comCopia,
  comEntradas,
  comEstesPorPerguntar,
  comPerguntas,
  desfazer as desfazerMudanca,
  destruidosDesde,
  diferenca,
  entradasAoRepor,
  entradasDe,
  escritaPorFazer,
  esquecer,
  historicoDe,
  mesmasEntradas,
  mudadosNoFicheiro,
  mudancaSemSegredos,
  mudouNumero,
  comAntigos,
  naoESegredo as marcarNormal,
  normaisDe,
  pareceSegredo,
  porJuntar,
  porResponder,
  Registo,
  type RespostaDaPessoa,
  semOsDoFicheiro,
  semPorJuntar,
  semTextos,
  semVersao,
} from "./versoes.ts";

const FILA = "pendentes.json";
const ESTADO = ".estado.json";
const PASTA_LIGADA = ".pasta.json";
/** The global memory as versions from before assistants read it, in the imported one's folder. */
const COPIA_DA_GLOBAL = "dono.md";
const DIAS_NO_ESTADO = 30;
const MAXIMO_DE_CHATS = 2_000;
const MAXIMO_POR_REVER = 50;
/** A folder on a network or in the cloud may never answer: nobody waits longer than this for it. */
const LIMITE_DA_PASTA = "2 seconds";
const PAUSA_DA_PASTA_MS = 60_000;
/** The most of the folder's file the page shows. */
const MAXIMO_A_MOSTRAR = 20_000;

const EstadoChat = Schema.Struct({
  entregueEm: Schema.NullOr(Schema.String),
  compactadoEm: Schema.NullOr(Schema.String),
  porRever: Schema.Array(RunId),
  /** The agent's session it was delivered to last. */
  sessao: Schema.optionalKey(
    Schema.Struct({ id: Schema.String, nativa: Schema.NullOr(Schema.String) }),
  ),
  /** When this chat's state last changed: old ones leave. */
  tocadoEm: Schema.optionalKey(Schema.String),
  // JOCA: PROATIVIDADE — the level delivered last.
  proatividade: Schema.optionalKey(Schema.String),
  // JOCA: LIMPO — the local day `<joca_configuracao>` went last: at most once a day.
  configuracaoEm: Schema.optionalKey(Schema.String),
  /** What was saved from this chat since its last line about it. */
  guardado: Schema.optionalKey(Schema.Array(JocaMemoryChange)),
});
type EstadoChat = typeof EstadoChat.Type;
const Estado = Schema.Struct({
  versao: Schema.Literal(1),
  chats: Schema.Record(Schema.String, EstadoChat),
  /** The last review that touched each memory, by `chaveDe`. */
  revisoes: Schema.Record(Schema.String, JocaMemoryReview),
  /** Proposals that left each full queue, by `chaveDe`, since the person last decided one there. */
  descartadas: Schema.optionalKey(Schema.Record(Schema.String, Schema.Int)),
  /** The memory from before assistants joined the global one; since then `dono.md` mirrors it. */
  donoAdotado: Schema.optionalKey(Schema.Boolean),
});
type Estado = typeof Estado.Type;
const ESTADO_VAZIO: Estado = { versao: 1, chats: {}, revisoes: {} };
const CHAT_VAZIO: EstadoChat = { entregueEm: null, compactadoEm: null, porRever: [] };
const decodeEstado = Schema.decodeUnknownExit(Schema.fromJsonString(Estado));
const encodeEstado = Schema.encodeEffect(Schema.fromJsonString(Estado));
const Fila = Schema.Array(JocaMemoryPending);
const decodeFila = Schema.decodeUnknownExit(Schema.fromJsonString(Fila));
const encodeFila = Schema.encodeEffect(Schema.fromJsonString(Fila));
const decodeRegisto = Schema.decodeUnknownOption(Schema.fromJsonString(Registo));
const encodeRegisto = Schema.encodeEffect(Schema.fromJsonString(Registo));
const decodeLigacao = Schema.decodeUnknownOption(Schema.fromJsonString(Pasta.Ligacao));
const encodeLigacao = Schema.encodeEffect(Schema.fromJsonString(Pasta.Ligacao));

// One per process: several layer graphs may each build this service, and all write the same files.
const cadeado = Semaphore.makeUnsafe(1);

/** By folder: operations that never answered, and until when it is not asked again. */
const respostaDasPastas = new Map<string, { presas: number; pausaAte: number }>();
class PastaSemResposta extends Schema.TaggedError<PastaSemResposta>()("PastaSemResposta", {}) {}

type Acerto = Pick<JocaMemoryFolder, "state" | "apart">;

/** How much of a text the page shows to say which one it is. */
const INICIO = 80;

/**
 * What `.pasta.json` keeps of an entry only serves to compare, so one with a secret goes as a digest:
 * without it at all, the folder's file would bring a deleted one back.
 */
const resumir = (entrada: string) => (temSegredo(entrada) ? `resumo:${digest(entrada)}` : entrada);
const resumirTexto = (texto: string) => juntarEntradas(lerEntradas(texto).map(resumir));

/** The same link without a secret in what it remembers; the same object when it had none. */
function ligacaoSemSegredos(ligacao: Pasta.Ligacao): Pasta.Ligacao {
  const comSegredo = [ligacao.espelho, ligacao.tentado].some(
    (texto) => texto != null && lerEntradas(texto).some(temSegredo),
  );
  if (!comSegredo) return ligacao;
  return {
    ...ligacao,
    espelho: ligacao.espelho === null ? null : resumirTexto(ligacao.espelho),
    ...(ligacao.tentado === undefined ? {} : { tentado: resumirTexto(ligacao.tentado) }),
  };
}

const semSegredosNosChats = (estado: Estado): Estado => {
  const comSegredos = Object.values(estado.chats)
    .flatMap(({ guardado = [] }) => guardado)
    .some(({ added, removed, edited = [] }) =>
      [...added, ...removed, ...edited.flatMap(({ from, to }) => [from, to])].some(temSegredo),
    );
  if (!comSegredos) return estado;
  return {
    ...estado,
    chats: Object.fromEntries(
      Object.entries(estado.chats).map(([id, chat]) => [
        id,
        chat.guardado === undefined
          ? chat
          : { ...chat, guardado: chat.guardado.map(mudancaSemSegredos) },
      ]),
    ),
  };
};

const GLOBAL: JocaMemoryScope = { type: "global" };
const limiteDe = (scope: JocaMemoryScope) => JOCA_MEMORY_LIMITS[alvoDe(scope)];

const chaveDe = (scope: JocaMemoryScope): string =>
  scope.type === "global"
    ? "global"
    : scope.type === "project"
      ? `project:${scope.projectId}`
      : `assistant:${scope.assistantId}`;

export interface AmbitosDoFio {
  /** The global memory, then the chat's project and its assistant's own, when it has them. */
  readonly ambitos: ReadonlyArray<JocaMemoryScope>;
  /** Bots, routines and chats of an assistant on another machine: what they send waits for the person. */
  readonly soPropoe: boolean;
}

/** Where one memory lives. */
interface Lugar {
  readonly pasta: string;
  readonly nome: string;
  /** The folder of the queue its changes wait in. */
  readonly fila: string;
}

/** The assistant a chat answers to, when it lives on this machine: only then is its folder here. */
const assistenteDaqui = (autoridade: AutoridadeDoFio): AssistantId | null =>
  autoridade.tipo === "assistente" && autoridade.environmentId === null
    ? autoridade.assistantId
    : null;

const maisTarde = (a: number | null, b: number | null) =>
  a === null || b === null ? (a ?? b) : Math.max(a, b);

/** An assistant's queue from before scopes names none: all of it is that assistant's. */
const chaveDoPendente = (pendente: JocaMemoryPending, daFila: JocaMemoryScope): string =>
  chaveDe(pendente.scope ?? daFila);

interface ThreadDoJoca {
  readonly projectId: ProjectId;
  readonly lineage: OrchestrationV2AppThreadLineage;
}

export class JocaMemoria extends Context.Service<
  JocaMemoria,
  {
    /** For who does not name a scope: the global memory, then the imported assistant's notes. */
    readonly ler: Effect.Effect<JocaMemorySnapshot, JocaMemoryError>;
    readonly lerAmbito: (
      scope: JocaMemoryScope,
    ) => Effect.Effect<JocaMemorySnapshot, JocaMemoryError>;
    /** Where changes or passwords wait for the person to say, and how many. Never the text. */
    readonly aEspera: Effect.Effect<JocaMemoryWaitingResult["waiting"], JocaMemoryError>;
    /** The memories a chat reads and changes; null when the chat cannot be read. */
    readonly ambitosDoFio: (threadId: ThreadId) => Effect.Effect<AmbitosDoFio | null>;
    /** `target` in place of `scope`: the same two memories as `ler`, which it then returns. */
    readonly aplicar: (
      input: (JocaMemoryApplyInput | JocaMemoryScopedApplyInput) & {
        readonly origem: Origem;
        /**
         * Only when the person takes a password out, having read what happens to it. Without it, one
         * that leaves the memory waits for them among the facts left out.
         */
        readonly segredos?: RespostaDaPessoa;
        /** The chat it comes from, which then shows what was saved and offers to undo it. */
        readonly threadId?: ThreadId;
      },
    ) => Effect.Effect<JocaMemorySnapshot, JocaMemoryError>;
    /** After a run: a skill the assistant wrote by itself waits for the person before any session. */
    readonly acertarSkills: (threadId: ThreadId) => Effect.Effect<void>;
    /** What `aplicar` saved from this chat and no line has shown yet. */
    readonly tirarGuardado: (threadId: ThreadId) => Effect.Effect<ReadonlyArray<JocaMemoryChange>>;
    /** What could not come back: it no longer fits, or was changed again since. */
    readonly desfazer: (
      mudancas: ReadonlyArray<JocaMemoryChange>,
    ) => Effect.Effect<ReadonlyArray<string>, JocaMemoryError>;
    readonly historico: (
      scope: JocaMemoryScope,
    ) => Effect.Effect<JocaMemoryHistory, JocaMemoryError>;
    readonly repor: (
      input: JocaMemoryRestoreInput,
    ) => Effect.Effect<JocaMemorySnapshot, JocaMemoryError>;
    /** Deletes one earlier version, or one fact left out, for good. */
    readonly apagarVersao: (
      input: JocaMemoryRestoreInput,
    ) => Effect.Effect<JocaMemoryHistory, JocaMemoryError>;
    /** The person's word that a fact left out is no password: from now on it is like any other. */
    readonly naoESegredo: (
      input: JocaMemoryRestoreInput,
    ) => Effect.Effect<JocaMemorySnapshot, JocaMemoryError>;
    /** Puts these before the person, but for what the memory has or they answered already. */
    readonly perguntar: (
      scope: JocaMemoryScope,
      textos: ReadonlyArray<string>,
    ) => Effect.Effect<void, JocaMemoryError>;
    /** The digests of the texts the person destroyed in a memory. */
    readonly destruidos: (
      scope: JocaMemoryScope,
    ) => Effect.Effect<ReadonlySet<string>, JocaMemoryError>;
    /**
     * For when the app starts: the passwords earlier runs left in the versions go before the person,
     * and what they destroyed goes from what the app did not reach in time.
     */
    readonly limparSegredos: Effect.Effect<void>;
    readonly lerCopias: (
      input: JocaMemorySyncReadInput,
    ) => Effect.Effect<JocaMemorySyncReadResult, JocaMemoryError>;
    readonly receberCopias: (
      input: JocaMemorySyncWriteInput,
    ) => Effect.Effect<JocaMemorySyncWriteResult, JocaMemoryError>;
    readonly lerPasta: Effect.Effect<JocaMemoryFolderResult, JocaMemoryError>;
    readonly ligarPasta: (
      input: JocaMemoryFolderSetInput,
    ) => Effect.Effect<JocaMemoryFolderResult, JocaMemoryError>;
    readonly resolverPasta: (
      input: JocaMemoryFolderSettleInput,
    ) => Effect.Effect<JocaMemoryFolderResult, JocaMemoryError>;
    /** The person's no to a fact that did not fit when two machines joined. */
    readonly largarPorJuntar: (
      input: JocaMemoryDropLeftInput,
    ) => Effect.Effect<JocaMemorySnapshot, JocaMemoryError>;
    /**
     * JOCA's owner memory and its queue, from before scopes, join the global one. `jaVieram`: came in
     * on an earlier try, so one that is gone was deleted since; absent on the first try of an import.
     */
    readonly adotarDoDono: (
      pasta: string,
      jaVieram?: ReadonlyArray<string>,
    ) => Effect.Effect<void, JocaMemoryError>;
    readonly decidir: (
      input: JocaMemoryDecideInput,
    ) => Effect.Effect<JocaMemorySnapshot, JocaMemoryError>;
    /** How many proposals joined the queue. */
    readonly proporPendentes: (
      propostas: ReadonlyArray<Proposta>,
    ) => Effect.Effect<number, JocaMemoryError>;
    readonly eChatDoJoca: (threadId: ThreadId) => Effect.Effect<boolean>;
    readonly eDoJoca: (thread: ThreadDoJoca) => Effect.Effect<boolean>;
    /** "" when there is nothing to say or it went already; `confirmar` marks delivery. */
    readonly paraTurno: (input: {
      readonly thread: ThreadDoJoca & { readonly id: ThreadId };
      readonly sessaoNova: boolean;
      readonly sessao?: SessaoDoAgente;
    }) => Effect.Effect<{ readonly texto: string; readonly confirmar: Effect.Effect<void> }>;
    readonly marcarCompactacao: (threadId: ThreadId) => Effect.Effect<void>;
    /** The owner's runs waiting for the next review. */
    readonly contarMensagemDoDono: (
      threadId: ThreadId,
      runId: RunId,
    ) => Effect.Effect<ReadonlyArray<RunId>>;
    readonly tirarPorRever: (threadId: ThreadId) => Effect.Effect<ReadonlyArray<RunId>>;
    /** The chats with runs still to review, and when each was last touched: for when the app starts. */
    readonly chatsPorRever: Effect.Effect<
      ReadonlyArray<{ readonly threadId: ThreadId; readonly tocadoEm: number }>
    >;
    readonly registarRevisao: (
      review: JocaMemoryReview,
      ambitos: ReadonlyArray<JocaMemoryScope>,
    ) => Effect.Effect<void>;
    // JOCA: JOCA-V2 — INSTRUCOES.md and PREFERENCIAS.md, for Settings. No id: the imported assistant.
    readonly lerEscritorio: (
      assistantId?: AssistantId,
    ) => Effect.Effect<JocaOfficeSnapshot, JocaOfficeError>;
    readonly gravarEscritorio: (
      input: JocaOfficeWriteInput,
    ) => Effect.Effect<JocaOfficeSnapshot, JocaOfficeError>;
  }
>()("t3/joca/assistente/memoria/JocaMemoria") {}

export const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const projects = yield* ProjectService.ProjectService;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const assistentes = yield* JocaAssistentes.JocaAssistentes;
  const skills = yield* JocaSkills.JocaSkillsDoAssistente;
  // JOCA: PROATIVIDADE
  const definicoes = yield* Effect.serviceOption(ServerSettings.ServerSettingsService);

  const casa = jocaAssistantRoot(config.baseDir, path);
  const partilhada = path.join(config.baseDir, "memoria");
  const io = (detail: string, scope?: JocaMemoryScope) =>
    new JocaMemoryError({
      reason: "io",
      detail,
      ...(scope === undefined ? {} : { target: alvoDe(scope) }),
    });
  const agoraIso = DateTime.now.pipe(Effect.map(DateTime.formatIso));

  const importado = assistentes.importado.pipe(
    Effect.mapError(() => io("Could not read the assistants.")),
  );

  const lugarDaPropria = (secretaria: string): Lugar => {
    const pasta = path.join(secretaria, "memoria");
    return { pasta, nome: "notas.md", fila: pasta };
  };

  const lugarDe = (scope: JocaMemoryScope): Effect.Effect<Lugar, JocaMemoryError> => {
    switch (scope.type) {
      case "global":
        return Effect.succeed({ pasta: partilhada, nome: "global.md", fila: partilhada });
      case "project":
        return Effect.succeed({
          pasta: path.join(partilhada, "projetos"),
          // The id comes from the client: encoded, it cannot name another folder.
          nome: `${encodeURIComponent(scope.projectId)}.md`,
          fila: partilhada,
        });
      case "assistant":
        return assistentes.secretaria(scope.assistantId).pipe(
          Effect.map(lugarDaPropria),
          Effect.mapError(
            (error) =>
              new JocaMemoryError({
                reason: error.reason === "not-found" ? "invalid" : "io",
                detail: error.detail,
                target: "notes",
              }),
          ),
        );
    }
  };

  /** A missing file is empty; one that exists but cannot be read is an error, never empty. */
  const lerTexto = (pasta: string, nome: string) =>
    fileSystem.readFileString(path.join(pasta, nome)).pipe(
      Effect.asSome,
      Effect.catchIf(
        (error) => error.reason._tag === "NotFound",
        () => Effect.succeedNone,
      ),
    );

  const escrever = (pasta: string, nome: string, conteudo: string) => {
    const temporario = path.join(pasta, `${nome}.tmp`);
    return fileSystem
      .makeDirectory(pasta, { recursive: true, mode: 0o700 })
      .pipe(
        Effect.andThen(fileSystem.writeFileString(temporario, conteudo, { mode: 0o600 })),
        Effect.andThen(fileSystem.rename(temporario, path.join(pasta, nome))),
      );
  };

  const nomeDoRegisto = (lugar: Lugar) => `.${lugar.nome}.versoes.json`;

  const gravarRegisto = (lugar: Lugar, registo: Registo) =>
    encodeRegisto(registo).pipe(
      Effect.flatMap((json) => escrever(lugar.pasta, nomeDoRegisto(lugar), json)),
      Effect.mapError(() => io("Could not write the versions of a memory.")),
    );
  /** The memory's file is right: what was still to be written never is again. */
  const largarPorEscrever = (lugar: Lugar, { porEscrever: _, ...registo }: Registo) =>
    gravarRegisto(lugar, registo).pipe(
      Effect.catch((cause) =>
        Effect.logWarning("A memory's record still says what to write", { cause }),
      ),
    );

  /** A memory's file and when it was last written. */
  const verFicheiro = Effect.fnUntraced(function* (lugar: Lugar) {
    const texto = yield* lerTexto(lugar.pasta, lugar.nome);
    if (Option.isNone(texto)) return null;
    const { mtime } = yield* fileSystem.stat(path.join(lugar.pasta, lugar.nome));
    const em = Option.match(mtime, { onNone: () => 0, onSome: (data) => data.getTime() });
    return { texto: texto.value, em };
  });

  /** The memories whose file is known to be the one their record speaks of. */
  const certas = new Set<string>();
  const aEscrever = Semaphore.makeUnsafe(1);
  /**
   * Writes the memory's file when the app stopped after its record and before it. Null when there
   * is nothing to finish; the text it should have, when it still could not be written.
   */
  const acabarEscrita = Effect.fnUntraced(function* (lugar: Lugar, scope: JocaMemoryScope) {
    const ficheiro = path.join(lugar.pasta, lugar.nome);
    if (certas.has(ficheiro)) return null;
    const json = yield* lerTexto(lugar.pasta, nomeDoRegisto(lugar));
    const registo = Option.getOrNull(Option.flatMap(json, decodeRegisto));
    const antes = registo?.porEscrever;
    if (registo === null || antes === undefined) {
      certas.add(ficheiro);
      return null;
    }
    const agora = yield* verFicheiro(lugar);
    const intocado =
      agora !== null &&
      agora.em === antes.em &&
      (antes.texto === undefined
        ? agora.texto.length === antes.tamanho
        : agora.texto === antes.texto);
    if (intocado) {
      const texto = juntarEntradas(entradasDe(registo, limiteDe(scope)));
      const porFazer = yield* escrever(lugar.pasta, lugar.nome, texto).pipe(
        Effect.andThen(scope.type === "global" ? copiarParaVersoesAntigas(texto) : Effect.void),
        Effect.as(null),
        Effect.catch((cause) =>
          Effect.logWarning("A memory is still to be written", { cause }).pipe(Effect.as(texto)),
        ),
      );
      if (porFazer !== null) return porFazer;
    }
    yield* largarPorEscrever(lugar, registo);
    certas.add(ficheiro);
    return null;
  }, aEscrever.withPermits(1));

  const lerLugar = (lugar: Lugar, scope: JocaMemoryScope) =>
    acabarEscrita(lugar, scope).pipe(
      Effect.flatMap((porEscrever) =>
        porEscrever === null ? lerTexto(lugar.pasta, lugar.nome) : Effect.succeedSome(porEscrever),
      ),
      Effect.map(Option.match({ onNone: (): ReadonlyArray<string> => [], onSome: lerEntradas })),
      Effect.mapError(() => io(`Could not read ${path.join(lugar.pasta, lugar.nome)}.`, scope)),
    );
  const lerEntradasDe = (scope: JocaMemoryScope) =>
    lugarDe(scope).pipe(Effect.flatMap((lugar) => lerLugar(lugar, scope)));

  /** What the person said is no password there. None when that cannot be read: it stays blocked. */
  const normaisEm = (lugar: Lugar): Effect.Effect<ENormal> =>
    lerTexto(lugar.pasta, nomeDoRegisto(lugar)).pipe(
      Effect.map((json) => normaisDe(Option.getOrNull(Option.flatMap(json, decodeRegisto)))),
      Effect.orElseSucceed(() => normaisDe(null)),
    );
  /** A memory as the agents get it. */
  const lerVistas = Effect.fnUntraced(function* (scope: JocaMemoryScope) {
    const lugar = yield* lugarDe(scope);
    const entradas = yield* lerLugar(lugar, scope);
    const eNormal = yield* normaisEm(lugar);
    return entradas.map((entrada) => verEntrada(entrada, eNormal));
  });

  const comDisco = Effect.provideContext(
    Context.make(FileSystem.FileSystem, fileSystem).pipe(Context.add(Path.Path, path)),
  );

  const ilegivel = (ficheiro: string) =>
    io(`${ficheiro} is damaged, so nothing was saved. Put it right or move it out of there.`);

  /** The versions of a memory, with whatever was written to its file by other hands since. */
  const registoDe = Effect.fnUntraced(
    function* (lugar: Lugar, scope: JocaMemoryScope) {
      const porEscrever = yield* acabarEscrita(lugar, scope);
      const json = yield* lerTexto(lugar.pasta, nomeDoRegisto(lugar));
      const guardado = Option.getOrNull(Option.flatMap(json, decodeRegisto));
      if (guardado === null && Option.isSome(json)) {
        return yield* ilegivel(path.join(lugar.pasta, nomeDoRegisto(lugar)));
      }
      // Passwords saved in the versions before they were kept out go before the person.
      const limpo = guardado === null ? null : comPerguntas(guardado);
      if (limpo !== null && limpo !== guardado) yield* gravarRegisto(lugar, limpo);
      if (porEscrever !== null) return { registo: limpo, porGuardar: false };
      const ficheiro = yield* verFicheiro(lugar);
      const registo = comEntradas(limpo, ficheiro === null ? [] : lerEntradas(ficheiro.texto), {
        quando: ficheiro?.em ?? (yield* Clock.currentTimeMillis),
        limite: limiteDe(scope),
      });
      return { registo, porGuardar: registo !== limpo };
    },
    Effect.mapError((error) =>
      error._tag === "JocaMemoryError" ? error : io("Could not read the versions of a memory."),
    ),
  );

  const lerLigacao = lerTexto(partilhada, PASTA_LIGADA).pipe(
    Effect.map((texto) => Option.getOrNull(Option.flatMap(texto, decodeLigacao))),
    Effect.mapError(() => io("Could not read which folder is linked.")),
  );
  const gravarLigacao = (ligacao: Pasta.Ligacao) =>
    encodeLigacao(ligacao).pipe(
      Effect.flatMap((json) => escrever(partilhada, PASTA_LIGADA, json)),
      Effect.mapError(() => io("Could not write which folder is linked.")),
    );

  /** Everything the app does in the linked folder goes through here. */
  const naPasta = Effect.fnUntraced(function* <A, E>(
    pasta: string,
    acao: Effect.Effect<A, E, FileSystem.FileSystem | Path.Path>,
    insistir = false,
  ) {
    const agora = yield* Clock.currentTimeMillis;
    const resposta = respostaDasPastas.get(pasta) ?? { presas: 0, pausaAte: 0 };
    // A stuck operation holds one of the process's few disk threads, so there is never a second.
    if (resposta.presas > 0 || (!insistir && agora < resposta.pausaAte)) {
      return yield* new PastaSemResposta();
    }
    // Detached: the disk cannot be interrupted, only left behind.
    const fibra = yield* acao.pipe(comDisco, Effect.forkDetach);
    const saida = yield* Fiber.join(fibra).pipe(Effect.timeoutOption(LIMITE_DA_PASTA));
    if (Option.isSome(saida)) {
      respostaDasPastas.delete(pasta);
      return saida.value;
    }
    resposta.presas += 1;
    resposta.pausaAte = agora + PAUSA_DA_PASTA_MS;
    respostaDasPastas.set(pasta, resposta);
    yield* Fiber.await(fibra).pipe(
      Effect.andThen(
        Effect.sync(() => {
          resposta.presas -= 1;
        }),
      ),
      Effect.forkDetach,
    );
    return yield* new PastaSemResposta();
  });

  /** `dono.md`, for versions from before assistants. */
  const copiarParaVersoesAntigas = (texto: string) =>
    assistentes.importacao.pipe(
      // Until its memory came in, `dono.md` is the only place that has it.
      Effect.flatMap((importacao) =>
        importacao === null || ["backup", "identity", "memory"].includes(importacao.step)
          ? Effect.succeedNone
          : importado,
      ),
      Effect.flatMap(
        Option.match({
          onNone: () => Effect.void,
          onSome: ({ pasta }) => escrever(path.join(pasta, "memoria"), COPIA_DA_GLOBAL, texto),
        }),
      ),
      Effect.catch((cause) =>
        Effect.logWarning("The global memory was not copied for older versions", { cause }),
      ),
    );

  /**
   * The one place that writes a memory's own file, after its record: the file alone would say that
   * a fact is gone and not where it went. `acabarEscrita` does the rest if the app stops half way.
   */
  const gravarNaApp = Effect.fnUntraced(
    function* (scope: JocaMemoryScope, lugar: Lugar, registo: Registo) {
      const ficheiro = path.join(lugar.pasta, lugar.nome);
      const falhou = () => io(`Could not write ${ficheiro}.`, scope);
      const texto = juntarEntradas(entradasDe(registo, limiteDe(scope)));
      const { porEscrever: _, ...novo } = registo;
      const antes = yield* verFicheiro(lugar).pipe(Effect.mapError(falhou));
      yield* Effect.gen(function* () {
        // Without a file there is nothing to lose, and one the person deleted stays deleted.
        if (antes === null) {
          yield* escrever(lugar.pasta, lugar.nome, texto).pipe(Effect.mapError(falhou));
          return yield* gravarRegisto(lugar, novo);
        }
        yield* gravarRegisto(lugar, { ...novo, porEscrever: escritaPorFazer(antes) });
        // The record has the change, so it is made: the file follows on the next read.
        yield* escrever(lugar.pasta, lugar.nome, texto).pipe(
          Effect.andThen(largarPorEscrever(lugar, novo)),
          Effect.catch((cause) =>
            Effect.logWarning("A memory is still to be written", { cause }).pipe(
              Effect.andThen(Effect.sync(() => certas.delete(ficheiro))),
            ),
          ),
        );
      }).pipe(Effect.onError(() => Effect.sync(() => certas.delete(ficheiro))));
      if (scope.type === "global") yield* copiarParaVersoesAntigas(texto);
    },
    aEscrever.withPermits(1),
    Effect.uninterruptible,
  );

  /** The proposals about what the person destroyed, unless the memory has it again. */
  const limparFila = (scope: JocaMemoryScope, pasta: string, registo: Registo) =>
    lerFila(pasta).pipe(
      Effect.flatMap((fila) => {
        // The projects' proposals share a queue with the global memory's.
        const daFila = scope.type === "project" ? GLOBAL : scope;
        const destruidos = destroyedTexts(registo);
        const agora = new Set(entradasDe(registo, limiteDe(scope)));
        const limpa = semSegredosNaFila(
          fila,
          (item) => (texto) =>
            // From before scopes, the owner's proposals are about the global memory.
            chaveDoPendente(item, item.target === "owner" ? GLOBAL : daFila) === chaveDe(scope) &&
            destruidos.has(digest(texto)) &&
            !agora.has(texto),
        );
        return limpa === fila ? Effect.void : escreverFila(pasta, limpa);
      }),
      Effect.catch((cause) =>
        Effect.logWarning("A queue of the memory was not cleaned", { cause }),
      ),
    );

  /** After a write: what the person destroyed since `antes` leaves all else that is kept. */
  const largarDestruidos = Effect.fnUntraced(function* (
    scope: JocaMemoryScope,
    lugar: Lugar,
    antes: Registo | null,
    depois: Registo,
  ) {
    const destruidos = destruidosDesde(antes, depois);
    if (destruidos.size === 0) return;
    yield* limparFila(scope, lugar.fila, depois);
    yield* limparArquivadas(destruidos, scope.type === "global" ? destruidos : new Set());
  });

  /**
   * The one place that writes in the linked folder. What the person changed in its file joins the
   * memory first; when it does not fit, or the folder does not answer, the file is left as it is.
   */
  const acertarComAPasta = Effect.fnUntraced(
    function* (insistir: boolean) {
      const ligacao = yield* lerLigacao;
      if (ligacao?.mode !== "write") return { state: "ok" } satisfies Acerto;
      const pasta = ligacao.path;
      const lido = yield* naPasta(
        pasta,
        Effect.gen(function* () {
          if (!(yield* Pasta.pastaExiste(pasta))) return null;
          return { texto: yield* Pasta.lerFicheiroDaApp(pasta) };
        }),
        insistir,
      );
      if (lido === null) return { state: "missing" } satisfies Acerto;
      const la = lido.texto === null ? [] : lerEntradas(lido.texto);
      const lugar = yield* lugarDe(GLOBAL);
      const aqui = yield* lerLugar(lugar, GLOBAL);
      const resumidas = la.map(resumir);
      const tentado =
        ligacao.tentado === undefined ? null : lerEntradas(ligacao.tentado).map(resumir);
      const base =
        tentado !== null && la.length > 0 && mesmasEntradas(resumidas, tentado)
          ? tentado
          : ligacao.espelho === null
            ? null
            : lerEntradas(ligacao.espelho).map(resumir);
      const apart = {
        app: juntarEntradas(aqui),
        file: (lido.texto ?? "").slice(0, MAXIMO_A_MOSTRAR),
      };
      if (la.length === 0 && aqui.length > 0 && base !== null && base.length > 0) {
        return { state: "empty", apart } satisfies Acerto;
      }
      let juntas = aqui;
      if (!mesmasEntradas(resumidas, base ?? [])) {
        const antes = new Set(base ?? []);
        juntas = [
          ...aqui.filter((entrada) => !antes.has(resumir(entrada)) || la.includes(entrada)),
          ...la.filter((entrada) => !antes.has(resumir(entrada)) && !aqui.includes(entrada)),
        ];
        if (ocupacao(juntas) > limiteDe(GLOBAL)) {
          return { state: "too-long", apart } satisfies Acerto;
        }
        if (!mesmasEntradas(juntas, aqui)) {
          const { registo } = yield* registoDe(lugar, GLOBAL);
          const quando = yield* Clock.currentTimeMillis;
          const limite = limiteDe(GLOBAL);
          // Deleted there on purpose, or an old copy of the file saved over this one: no telling.
          const sairam = aqui.filter((entrada) => !juntas.includes(entrada));
          const edicoes =
            registo === null
              ? []
              : mudadosNoFicheiro(
                  registo,
                  sairam,
                  juntas.filter((entrada) => !aqui.includes(entrada)),
                );
          const faltam = sairam.filter((entrada) => !edicoes.some((par) => par.from === entrada));
          const semEles =
            registo === null || faltam.length === 0
              ? registo
              : semOsDoFicheiro(registo, faltam, quando, limite);
          const novo = comEntradas(semEles, juntas, { quando, limite, edicoes });
          if (novo !== null) {
            yield* gravarNaApp(
              GLOBAL,
              lugar,
              comAntigos(novo, edicoes.filter(mudouNumero), quando),
            );
          }
        }
      }
      const { tentado: _, ...ligada } = ligacao;
      const texto = juntarEntradas(juntas);
      const lembrado = juntarEntradas(juntas.map(resumir));
      if (lido.texto === null || !mesmasEntradas(la, juntas)) {
        yield* gravarLigacao({ ...ligada, tentado: lembrado });
        yield* naPasta(pasta, Pasta.gravarFicheiroDaApp(pasta, texto, lido.texto), insistir);
        yield* gravarLigacao({ ...ligada, espelho: lembrado });
      } else if (
        ligacao.espelho === null ||
        !mesmasEntradas(lerEntradas(ligacao.espelho).map(resumir), resumidas)
      ) {
        yield* gravarLigacao({ ...ligada, espelho: lembrado });
      }
      return { state: "ok" } satisfies Acerto;
    },
    Effect.catch((cause) =>
      Effect.logWarning("The linked folder was left as it is", { cause }).pipe(
        Effect.as<Acerto>({
          state: cause._tag === "PastaSemResposta" ? "no-answer" : "unreadable",
        }),
      ),
    ),
  );

  const gravarMemoria = Effect.fnUntraced(function* (
    scope: JocaMemoryScope,
    lugar: Lugar,
    registo: Registo,
    antes: Registo | null,
  ) {
    yield* gravarNaApp(scope, lugar, registo);
    yield* largarDestruidos(scope, lugar, antes, registo);
    if (scope.type === "global") yield* acertarComAPasta(false);
  });

  /** The memory holds `entradas` from now on. */
  const gravarEntradas = Effect.fnUntraced(function* (
    scope: JocaMemoryScope,
    lugar: Lugar,
    entradas: ReadonlyArray<string>,
    edicoes?: JocaMemoryChange["edited"],
    segredos?: RespostaDaPessoa,
  ) {
    const { registo } = yield* registoDe(lugar, scope);
    const novo = comEntradas(registo, entradas, {
      quando: yield* Clock.currentTimeMillis,
      limite: limiteDe(scope),
      edicoes,
      segredos,
    });
    if (novo !== null && novo !== registo) yield* gravarMemoria(scope, lugar, novo, registo);
  });

  const lerFila = Effect.fnUntraced(function* (pasta: string) {
    const texto = yield* lerTexto(pasta, FILA).pipe(
      Effect.mapError(() => io(`Could not read ${path.join(pasta, FILA)}.`)),
    );
    if (Option.isNone(texto)) return [];
    const decoded = decodeFila(texto.value);
    if (decoded._tag === "Success") return decoded.value;
    return yield* ilegivel(path.join(pasta, FILA));
  });
  const escreverFila = (pasta: string, fila: ReadonlyArray<JocaMemoryPending>) =>
    encodeFila(fila).pipe(
      Effect.flatMap((json) => escrever(pasta, FILA, json)),
      Effect.mapError(() => io(`Could not write ${path.join(pasta, FILA)}.`)),
    );

  const lerEstado = Effect.gen(function* () {
    const texto = yield* lerTexto(partilhada, ESTADO);
    if (Option.isNone(texto)) return ESTADO_VAZIO;
    const decoded = decodeEstado(texto.value);
    if (decoded._tag === "Success") return decoded.value;
    yield* Effect.logWarning("The memory state was unreadable; starting it empty");
    return ESTADO_VAZIO;
  }).pipe(
    Effect.catch((cause) =>
      Effect.logWarning("The memory state was unreadable; starting it empty", { cause }).pipe(
        Effect.as(ESTADO_VAZIO),
      ),
    ),
  );

  /** Reads, changes and writes the state; false (and a log) when it failed. For who has the lock. */
  const mudarEstadoSemCadeado = Effect.fn("JocaMemoria.mudarEstado")(
    function* (_operacao: string, mudar: (estado: Estado, agora: string) => Estado) {
      const novo = mudar(yield* lerEstado, yield* agoraIso);
      const limite = (yield* Clock.currentTimeMillis) - DIAS_NO_ESTADO * 24 * 60 * 60 * 1000;
      const chats = Object.fromEntries(
        Object.entries(novo.chats)
          .filter(([, chat]) => chat.tocadoEm !== undefined && Date.parse(chat.tocadoEm) >= limite)
          .slice(-MAXIMO_DE_CHATS),
      );
      const revisoes = Object.fromEntries(
        Object.entries(novo.revisoes).filter(([, revisao]) => Date.parse(revisao.at) >= limite),
      );
      yield* escrever(partilhada, ESTADO, yield* encodeEstado({ ...novo, chats, revisoes }));
      return true;
    },
    (effect, operacao) =>
      effect.pipe(
        Effect.catch((cause) =>
          Effect.logWarning("JOCA memory state update failed", { operacao, cause }).pipe(
            Effect.as(false),
          ),
        ),
      ),
  );
  const mudarEstado = (...args: Parameters<typeof mudarEstadoSemCadeado>) =>
    mudarEstadoSemCadeado(...args).pipe(cadeado.withPermits(1));

  /** The chat moves to the end, so the cap drops the chats touched least recently. */
  const mudarChat = (
    operacao: string,
    threadId: ThreadId,
    mudar: (chat: EstadoChat, agora: string) => EstadoChat,
  ) =>
    mudarEstado(operacao, (estado, agora) => {
      const outros = Object.fromEntries(
        Object.entries(estado.chats).filter(([id]) => id !== threadId),
      );
      const chat = mudar(estado.chats[threadId] ?? CHAT_VAZIO, agora);
      return { ...estado, chats: { ...outros, [threadId]: { ...chat, tocadoEm: agora } } };
    });

  const ficheiroVisto = (
    scope: JocaMemoryScope,
    entradas: ReadonlyArray<string>,
    guardado: Registo | null,
  ): JocaMemoryFile => {
    const eNormal = normaisDe(guardado);
    const parece = pareceSegredo(guardado);
    return {
      target: alvoDe(scope),
      scope,
      entries: entradas.map((text) => ({
        ...verEntrada(text, eNormal),
        ...(parece(text) ? { secret: true } : {}),
      })),
      used: ocupacao(entradas),
      limit: limiteDe(scope),
    };
  };

  const viaja = Effect.fnUntraced(function* (scope: JocaMemoryScope) {
    const chave = chaveDe(scope);
    return [...(yield* porChave).values()].some((outra) => chaveDe(outra) === chave);
  });

  const vistaDe = Effect.fnUntraced(function* (scope: JocaMemoryScope) {
    const lugar = yield* lugarDe(scope);
    const chave = chaveDe(scope);
    const estado = yield* lerEstado;
    const dropped = estado.descartadas?.[chave] ?? 0;
    // The memory itself is still shown when what goes with it cannot be read.
    const registo = yield* Effect.option(registoDe(lugar, scope));
    const fila = yield* Effect.option(lerFila(lugar.fila));
    const unreadable = [
      ...(Option.isNone(registo) ? [path.join(lugar.pasta, nomeDoRegisto(lugar))] : []),
      ...(Option.isNone(fila) ? [path.join(lugar.fila, FILA)] : []),
    ];
    const guardado = Option.isSome(registo) ? registo.value.registo : null;
    const left = porJuntar(guardado, limiteDe(scope));
    const toAnswer = porResponder(guardado, limiteDe(scope));
    const tooLong = guardado?.compridos ?? [];
    const ligacao = scope.type === "global" ? yield* Effect.option(lerLigacao) : Option.none();
    return {
      files: [
        {
          ...ficheiroVisto(scope, yield* lerLugar(lugar, scope), guardado),
          ...(Option.isSome(ligacao) && ligacao.value?.mode === "write" ? { inFolder: true } : {}),
        },
      ],
      pending: Option.getOrElse(fila, (): ReadonlyArray<JocaMemoryPending> => []).filter(
        (item) => chaveDoPendente(item, scope) === chave,
      ),
      review: estado.revisoes[chave] ?? null,
      ...(unreadable.length === 0 ? {} : { unreadable }),
      ...(tooLong.length === 0 ? {} : { tooLong }),
      ...(toAnswer === 0 ? {} : { toAnswer }),
      ...(dropped === 0 ? {} : { dropped }),
      ...(left.length === 0
        ? {}
        : { left: left.map(({ id, text }) => ({ id, text: text ?? "" })) }),
      ...(scope.type !== "project" || (yield* viaja(scope)) ? {} : { staysHere: true }),
    } satisfies JocaMemorySnapshot;
  });

  const aEspera = Effect.gen(function* () {
    const contas = new Map<string, JocaMemoryWaitingResult["waiting"][number]>();
    const somar = (scope: JocaMemoryScope, quantas: number, toAnswer?: number) => {
      const chave = chaveDe(scope);
      contas.set(chave, {
        scope,
        count: (contas.get(chave)?.count ?? 0) + quantas,
        ...(toAnswer === undefined ? {} : { toAnswer }),
      });
    };
    const contar = (fila: ReadonlyArray<JocaMemoryPending>, daFila: JocaMemoryScope) => {
      for (const item of fila) somar(item.scope ?? daFila, 1);
    };
    // One damaged queue does not hide the others; its own page says so.
    const daPasta = (pasta: string) => lerFila(pasta).pipe(Effect.orElseSucceed(() => []));
    contar(yield* daPasta((yield* lugarDe(GLOBAL)).fila), GLOBAL);
    const lista = yield* assistentes.listar.pipe(
      Effect.mapError(() => io("Could not read the assistants.")),
    );
    for (const { id, state } of lista) {
      if (state !== "ready") continue;
      const scope: JocaMemoryScope = { type: "assistant", assistantId: id };
      contar(yield* daPasta((yield* lugarDe(scope)).fila), scope);
    }
    for (const scope of yield* todosOsAmbitos) {
      const lido = yield* lugarDe(scope).pipe(
        Effect.flatMap((lugar) => registoDe(lugar, scope)),
        Effect.option,
      );
      const quantas = Option.isNone(lido) ? 0 : porResponder(lido.value.registo, limiteDe(scope));
      if (quantas > 0) somar(scope, quantas, quantas);
    }
    return [...contas.values()];
  }).pipe(cadeado.withPermits(1), Effect.withSpan("JocaMemoria.aEspera"));

  /** What clients from before scopes show. They cannot decode a pending `add`. */
  const vistaAntiga = Effect.gen(function* () {
    const global = yield* vistaDe(GLOBAL);
    const id = Option.map(yield* importado, (assistente) => assistente.id);
    const propria = Option.isNone(id)
      ? null
      : yield* vistaDe({ type: "assistant", assistantId: id.value });
    return {
      files: [
        ...global.files,
        ...(propria?.files ?? [
          { target: "notes" as const, entries: [], used: 0, limit: JOCA_MEMORY_LIMITS.notes },
        ]),
      ],
      pending: [...global.pending, ...(propria?.pending ?? [])].filter(
        (item) => item.action !== "add",
      ),
      review: propria?.review ?? global.review,
    } satisfies JocaMemorySnapshot;
  });

  const aplicarSemCadeado = Effect.fn("JocaMemoria.aplicarLote")(function* (
    input: Pick<JocaMemoryScopedApplyInput, "scope" | "operations"> & {
      readonly origem: Origem;
      readonly segredos?: RespostaDaPessoa | undefined;
    },
  ) {
    const { scope } = input;
    if (scope.type === "global") yield* acertarComAPasta(false);
    const lugar = yield* lugarDe(scope);
    const entradas = yield* lerLugar(lugar, scope);
    const resultado = aplicarLote({
      scope,
      entradas,
      operacoes: input.operations,
      limite: limiteDe(scope),
      origem: input.origem,
      eNormal: yield* normaisEm(lugar),
    });
    if (Result.isFailure(resultado)) return yield* resultado.failure;
    const { entradas: novas, edicoes } = resultado.success;
    yield* gravarEntradas(scope, lugar, novas, edicoes, input.segredos);
    return diferenca(scope, entradas, novas, edicoes);
  });

  const ler: JocaMemoria["Service"]["ler"] = acertarComAPasta(false).pipe(
    Effect.andThen(vistaAntiga),
    cadeado.withPermits(1),
    Effect.withSpan("JocaMemoria.ler"),
  );

  const lerAmbito: JocaMemoria["Service"]["lerAmbito"] = Effect.fn("JocaMemoria.lerAmbito")(
    function* (scope) {
      if (scope.type === "global") yield* acertarComAPasta(false);
      return yield* vistaDe(scope);
    },
    cadeado.withPermits(1),
  );

  const adotarDoDono: JocaMemoria["Service"]["adotarDoDono"] = Effect.fn(
    "JocaMemoria.adotarDoDono",
  )(function* (pasta, jaVieram) {
    const destino = yield* lugarDe(GLOBAL);
    const doDono = yield* lerLugar({ pasta, nome: COPIA_DA_GLOBAL, fila: pasta }, GLOBAL);
    const global = yield* lerLugar(destino, GLOBAL);
    // Only on the first try of an import: a later one can find a `dono.md` that the app has just
    // put back, dated today, which would replace what the person did since.
    if (jaVieram === undefined && (yield* lerEstado).donoAdotado === true) {
      // Back from an older version, which changes only its own file: the one changed last is right.
      const mudado = (ficheiro: string) =>
        fileSystem.stat(ficheiro).pipe(
          Effect.map(({ mtime }) => Option.match(mtime, { onNone: () => 0, onSome: Number })),
          Effect.orElseSucceed(() => 0),
        );
      if (
        !mesmasEntradas(doDono, global) &&
        (yield* mudado(path.join(pasta, COPIA_DA_GLOBAL))) >
          (yield* mudado(path.join(destino.pasta, destino.nome)))
      ) {
        yield* gravarEntradas(GLOBAL, destino, doDono);
      }
    } else {
      const falta = doDono.filter(
        (entrada) => !global.includes(entrada) && !jaVieram?.includes(entrada),
      );
      if (falta.length > 0) {
        yield* gravarEntradas(GLOBAL, destino, [...global, ...falta]);
      }
      yield* mudarEstadoSemCadeado("adopt", (estado) => ({ ...estado, donoAdotado: true }));
    }
    const fila = yield* lerFila(pasta);
    const daGlobal = fila.filter((item) => item.scope === undefined && item.target === "owner");
    if (daGlobal.length === 0) return;
    const atual = yield* lerFila(destino.fila);
    const novos = daGlobal.filter((item) => !atual.some(({ id }) => id === item.id));
    yield* escreverFila(destino.fila, [
      ...atual,
      ...novos.map((item) => ({ ...item, scope: GLOBAL })),
    ]);
    yield* escreverFila(
      pasta,
      fila.filter((item) => !daGlobal.includes(item)),
    );
  }, cadeado.withPermits(1));

  const semImportado = () =>
    new JocaMemoryError({
      reason: "invalid",
      detail: "This version keeps notes per assistant. Update the app to change them.",
      target: "notes",
    });

  const aplicarNoAmbito = Effect.fnUntraced(function* (
    input: Parameters<JocaMemoria["Service"]["aplicar"]>[0],
  ) {
    const { operations, origem, segredos } = input;
    if ("scope" in input) {
      const { scope } = input;
      const mudanca = yield* aplicarSemCadeado({ scope, operations, origem, segredos });
      return { mudanca, vista: yield* vistaDe(scope) };
    }
    const id = Option.map(yield* importado, (assistente) => assistente.id);
    const scope: JocaMemoryScope =
      input.target === "owner"
        ? GLOBAL
        : {
            type: "assistant",
            assistantId: yield* Effect.fromOption(id).pipe(Effect.mapError(semImportado)),
          };
    const mudanca = yield* aplicarSemCadeado({ scope, operations, origem, segredos });
    return { mudanca, vista: yield* vistaAntiga };
  }, cadeado.withPermits(1));

  const aplicar: JocaMemoria["Service"]["aplicar"] = Effect.fn("JocaMemoria.aplicar")(
    function* (input) {
      const aplicada = yield* aplicarNoAmbito(input);
      const { vista } = aplicada;
      const mudanca = mudancaSemSegredos(aplicada.mudanca);
      if (
        input.threadId !== undefined &&
        mudanca.added.length + mudanca.removed.length + (mudanca.edited?.length ?? 0) > 0
      ) {
        yield* mudarChat("saved", input.threadId, (chat) => ({
          ...chat,
          guardado: [...(chat.guardado ?? []), mudanca].slice(-MAXIMO_POR_REVER),
        }));
      }
      return vista;
    },
  );

  const tirarGuardado: JocaMemoria["Service"]["tirarGuardado"] = Effect.fn(
    "JocaMemoria.tirarGuardado",
  )(function* (threadId) {
    // Asked after every run: the state is only written when there is something to take.
    if (((yield* lerEstado).chats[threadId]?.guardado ?? []).length === 0) return [];
    let guardado: ReadonlyArray<JocaMemoryChange> = [];
    const gravado = yield* mudarChat("shown", threadId, ({ guardado: antes, ...chat }) => {
      guardado = antes ?? [];
      return chat;
    });
    return gravado ? guardado : [];
  });

  const caberOuFalhar = (scope: JocaMemoryScope, entradas: ReadonlyArray<string>, porque = "") => {
    const limite = limiteDe(scope);
    const usado = ocupacao(entradas);
    return usado <= limite
      ? Effect.void
      : Effect.fail(
          new JocaMemoryError({
            reason: "full",
            target: alvoDe(scope),
            detail: `The ${scope.type} memory would hold ${usado} of ${limite} characters.${porque}`,
            entries: [...entradas],
            needed: usado - limite,
          }),
        );
  };

  const desfazer: JocaMemoria["Service"]["desfazer"] = Effect.fn("JocaMemoria.desfazer")(function* (
    mudancas,
  ) {
    const falta: Array<string> = [];
    for (const mudanca of mudancas.toReversed()) {
      const { scope } = mudanca;
      if (scope.type === "global") yield* acertarComAPasta(false);
      const lugar = yield* lugarDe(scope);
      const entradas = yield* lerLugar(lugar, scope);
      const desfeita = desfazerMudanca(
        entradas,
        mudanca,
        (novas) => ocupacao(novas) <= limiteDe(scope),
      );
      falta.push(...desfeita.falta);
      yield* gravarEntradas(scope, lugar, desfeita.entradas, desfeita.edicoes);
    }
    return falta;
  }, cadeado.withPermits(1));

  const historico: JocaMemoria["Service"]["historico"] = Effect.fn("JocaMemoria.historico")(
    function* (scope) {
      const { registo } = yield* registoDe(yield* lugarDe(scope), scope);
      return historicoDe(registo, limiteDe(scope));
    },
    cadeado.withPermits(1),
  );

  const repor: JocaMemoria["Service"]["repor"] = Effect.fn("JocaMemoria.repor")(function* ({
    scope,
    versionId,
  }) {
    if (scope.type === "global") yield* acertarComAPasta(false);
    const lugar = yield* lugarDe(scope);
    const { registo } = yield* registoDe(lugar, scope);
    const agora = yield* lerLugar(lugar, scope);
    const entradas = entradasAoRepor(registo, versionId, agora);
    if (entradas === undefined) {
      return yield* new JocaMemoryError({
        reason: "invalid",
        detail: "This version is no longer kept.",
        target: alvoDe(scope),
      });
    }
    yield* caberOuFalhar(
      scope,
      entradas,
      agora.some(pareceSegredo(registo)) ? " The password it has now stays, and takes room." : "",
    );
    yield* gravarEntradas(scope, lugar, entradas);
    return yield* vistaDe(scope);
  }, cadeado.withPermits(1));

  const largarPorJuntar: JocaMemoria["Service"]["largarPorJuntar"] = Effect.fn(
    "JocaMemoria.largarPorJuntar",
  )(function* ({ scope, id, others = [] }) {
    const lugar = yield* lugarDe(scope);
    const { registo } = yield* registoDe(lugar, scope);
    const agora = yield* Clock.currentTimeMillis;
    let novo = registo;
    for (const um of [id, ...others]) {
      novo = porJuntar(novo, limiteDe(scope)).some((facto) => facto.id === um)
        ? semPorJuntar(novo!, um, agora, limiteDe(scope))
        : (esquecer(novo, um, agora, limiteDe(scope)) ?? novo);
    }
    if (novo !== null && novo !== registo) {
      yield* gravarRegisto(lugar, novo);
      yield* largarDestruidos(scope, lugar, registo, novo);
    }
    return yield* vistaDe(scope);
  }, cadeado.withPermits(1));

  const jaNaoHa = (scope: JocaMemoryScope) =>
    new JocaMemoryError({
      reason: "invalid",
      detail: "This version is no longer kept.",
      target: alvoDe(scope),
    });

  const naoESegredo: JocaMemoria["Service"]["naoESegredo"] = Effect.fn("JocaMemoria.naoESegredo")(
    function* ({ scope, versionId }) {
      const lugar = yield* lugarDe(scope);
      const { registo } = yield* registoDe(lugar, scope);
      const novo = marcarNormal(registo, versionId, yield* Clock.currentTimeMillis);
      if (novo === undefined) return yield* jaNaoHa(scope);
      yield* gravarRegisto(lugar, novo);
      return yield* vistaDe(scope);
    },
    cadeado.withPermits(1),
  );

  const perguntar: JocaMemoria["Service"]["perguntar"] = Effect.fn("JocaMemoria.perguntar")(
    function* (scope, textos) {
      const lugar = yield* lugarDe(scope);
      const { registo } = yield* registoDe(lugar, scope);
      const novo = comEstesPorPerguntar(registo, textos, yield* Clock.currentTimeMillis);
      if (novo.aside.length > (registo?.aside.length ?? 0)) yield* gravarRegisto(lugar, novo);
    },
    cadeado.withPermits(1),
  );

  const destruidos: JocaMemoria["Service"]["destruidos"] = Effect.fn("JocaMemoria.destruidos")(
    function* (scope) {
      const { registo } = yield* registoDe(yield* lugarDe(scope), scope);
      return new Set(registo === null ? [] : destroyedTexts(registo).keys());
    },
    cadeado.withPermits(1),
  );

  const apagarVersao: JocaMemoria["Service"]["apagarVersao"] = Effect.fn(
    "JocaMemoria.apagarVersao",
  )(function* ({ scope, versionId }) {
    const lugar = yield* lugarDe(scope);
    const { registo } = yield* registoDe(lugar, scope);
    const novo = semVersao(registo, versionId, yield* Clock.currentTimeMillis, limiteDe(scope));
    if (novo === undefined) return yield* jaNaoHa(scope);
    yield* gravarRegisto(lugar, novo);
    yield* largarDestruidos(scope, lugar, registo, novo);
    return historicoDe(novo, limiteDe(scope));
  }, cadeado.withPermits(1));

  /** Every memory this machine has: the global one, those of projects and those of assistants. */
  const todosOsAmbitos = Effect.gen(function* () {
    const projetos = yield* fileSystem
      .readDirectory(path.join(partilhada, "projetos"))
      .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
    const lista = yield* assistentes.listar.pipe(
      Effect.orElseSucceed((): ReadonlyArray<never> => []),
    );
    return [
      GLOBAL,
      ...projetos.flatMap((nome): ReadonlyArray<JocaMemoryScope> => {
        // A name the app never wrote is left alone.
        const id = Option.liftThrowable(decodeURIComponent)(
          /^\.(.+)\.md\.versoes\.json$/u.exec(nome)?.[1] ?? "",
        );
        return Option.isNone(id) || id.value === ""
          ? []
          : [{ type: "project", projectId: ProjectId.make(id.value) }];
      }),
      ...lista.map(({ id }): JocaMemoryScope => ({ type: "assistant", assistantId: id })),
    ];
  });

  const limparUm = Effect.fnUntraced(function* (scope: JocaMemoryScope) {
    const lugar = yield* lugarDe(scope);
    // Reading the versions puts their passwords before the person, and one deleted in the file too.
    const { registo, porGuardar } = yield* registoDe(lugar, scope);
    if (porGuardar && registo !== null) yield* gravarRegisto(lugar, registo);
    // Left by a write the app did not finish.
    for (const nome of [lugar.nome, nomeDoRegisto(lugar), FILA, ESTADO, PASTA_LIGADA]) {
      yield* fileSystem.remove(path.join(lugar.pasta, `${nome}.tmp`), { force: true });
    }
    if (registo === null) return [];
    yield* limparFila(scope, lugar.fila, registo);
    // One written again since is the memory's: what is kept elsewhere stays with it.
    const agora = new Set(entradasDe(registo, limiteDe(scope)).map(digest));
    return [...destroyedTexts(registo).keys()].filter((um) => !agora.has(um));
  });

  const listar = (pasta: string) =>
    fileSystem.readDirectory(pasta).pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));

  /** Memory folders nobody reads any more: of deleted assistants, and from before a restore. */
  const pastasArquivadas = Effect.gen(function* () {
    const apagados = (dados: string) => {
      const raiz = path.join(dados, PASTA_DOS_ASSISTENTES, PASTA_DOS_APAGADOS);
      return listar(raiz).pipe(
        Effect.map((nomes) => nomes.map((nome) => path.join(raiz, nome, "memoria"))),
      );
    };
    const daJoca = path.join(path.relative(config.baseDir, casa), "memoria");
    const pastas = yield* apagados(config.baseDir);
    const antes = path.join(config.stateDir, "joca-copias", "antes-da-reposicao");
    for (const reposicao of yield* listar(antes)) {
      const dados = path.join(antes, reposicao, "dados");
      const assistentesDeAntes = path.join(dados, PASTA_DOS_ASSISTENTES);
      pastas.push(
        path.join(dados, "memoria"),
        path.join(dados, "memoria", "projetos"),
        path.join(dados, daJoca),
        ...(yield* listar(assistentesDeAntes)).map((id) =>
          path.join(assistentesDeAntes, id, "memoria"),
        ),
        ...(yield* apagados(dados)),
      );
    }
    return pastas;
  });

  /** With its dates: which of two copies of a memory is later is told by them. */
  const reescrever = Effect.fnUntraced(function* (pasta: string, nome: string, conteudo: string) {
    const { atime, mtime } = yield* fileSystem.stat(path.join(pasta, nome));
    yield* escrever(pasta, nome, conteudo);
    if (Option.isNone(mtime)) return;
    const lido = Option.getOrElse(atime, () => mtime.value);
    yield* fileSystem.utimes(path.join(pasta, nome), lido, mtime.value);
  });

  /** Takes what the person destroyed out of one, and secrets out of what only serves to compare. */
  const limparArquivada = Effect.fnUntraced(function* (
    pasta: string,
    destruido: (texto: string) => boolean,
    quais?: ReadonlyArray<string>,
  ) {
    for (const nome of quais ?? (yield* listar(pasta))) {
      const ficheiro = path.join(pasta, nome);
      if (nome.endsWith(".md")) {
        const entradas = lerEntradas(yield* fileSystem.readFileString(ficheiro));
        const ficam = entradas.filter((entrada) => !destruido(entrada));
        if (ficam.length < entradas.length) {
          yield* reescrever(pasta, nome, juntarEntradas(ficam));
        }
      } else if (nome.endsWith(".versoes.json")) {
        const lido = decodeRegisto(yield* fileSystem.readFileString(ficheiro));
        if (Option.isNone(lido)) continue;
        const limpo = semTextos(lido.value, destruido);
        if (limpo !== lido.value) yield* reescrever(pasta, nome, yield* encodeRegisto(limpo));
      } else if (nome === FILA) {
        const lida = decodeFila(yield* fileSystem.readFileString(ficheiro));
        if (lida._tag !== "Success") continue;
        const limpa = semSegredosNaFila(lida.value, () => destruido);
        if (limpa !== lida.value) yield* reescrever(pasta, nome, yield* encodeFila(limpa));
      } else if (nome === PASTA_LIGADA) {
        const lida = decodeLigacao(yield* fileSystem.readFileString(ficheiro));
        if (Option.isNone(lida)) continue;
        const limpa = ligacaoSemSegredos(lida.value);
        if (limpa !== lida.value) yield* reescrever(pasta, nome, yield* encodeLigacao(limpa));
      } else if (nome === ESTADO) {
        const lido = decodeEstado(yield* fileSystem.readFileString(ficheiro));
        if (lido._tag !== "Success") continue;
        const limpo = semSegredosNosChats(lido.value);
        if (limpo !== lido.value) yield* reescrever(pasta, nome, yield* encodeEstado(limpo));
      } else if (nome.endsWith(".tmp")) {
        yield* fileSystem.remove(ficheiro, { force: true });
      }
    }
  });

  const naoLimpa = (onde: unknown) => (cause: unknown) =>
    Effect.logWarning("A memory was not cleaned of secrets", { onde, cause });

  /** What stays by a failure here goes when the app starts again. */
  const limparArquivadas = Effect.fnUntraced(function* (
    destruidos: ReadonlySet<string>,
    /** Those of the global memory, the only one `dono.md` is a copy of. */
    daGlobal: ReadonlySet<string>,
  ) {
    const destruido = (texto: string) => destruidos.has(digest(texto));
    for (const pasta of yield* pastasArquivadas) {
      yield* limparArquivada(pasta, destruido).pipe(Effect.catch(naoLimpa(pasta)));
    }
    // The copy for older versions follows the memory, unless the app stopped between the two.
    const pasta = path.join(casa, "memoria");
    if (daGlobal.size > 0 && (yield* listar(pasta)).includes(COPIA_DA_GLOBAL)) {
      yield* limparArquivada(pasta, (texto) => daGlobal.has(digest(texto)), [COPIA_DA_GLOBAL]).pipe(
        Effect.catch(naoLimpa(pasta)),
      );
    }
  });

  const limparSegredos: JocaMemoria["Service"]["limparSegredos"] = Effect.gen(function* () {
    const largados = new Set<string>();
    let daGlobal: ReadonlySet<string> = new Set();
    // One damaged thing is for its own page to say; the others are still cleaned.
    for (const scope of yield* todosOsAmbitos) {
      const dela = yield* limparUm(scope).pipe(
        Effect.catch((cause) => naoLimpa(scope)(cause).pipe(Effect.as([]))),
      );
      for (const um of dela) largados.add(um);
      if (scope.type === "global") daGlobal = new Set(dela);
    }
    yield* limparArquivadas(largados, daGlobal);
    const ligacao = yield* lerLigacao.pipe(Effect.orElseSucceed(() => null));
    if (ligacao !== null && ligacaoSemSegredos(ligacao) !== ligacao) {
      yield* gravarLigacao(ligacaoSemSegredos(ligacao)).pipe(Effect.catch(naoLimpa(PASTA_LIGADA)));
    }
    const estado = yield* lerEstado;
    if (semSegredosNosChats(estado) !== estado) {
      yield* mudarEstadoSemCadeado("secrets", semSegredosNosChats);
    }
  }).pipe(cadeado.withPermits(1), Effect.withSpan("JocaMemoria.limparSegredos"));

  /** The memories other machines can share with this one, by the name they have on all of them. */
  const porChave = Effect.gen(function* () {
    const mapa = new Map<string, JocaMemoryScope>([["global", GLOBAL]]);
    const lista = yield* assistentes.listar.pipe(
      Effect.mapError(() => io("Could not read the assistants.")),
    );
    for (const { id, state } of lista) {
      if (state === "ready") mapa.set(`assistant:${id}`, { type: "assistant", assistantId: id });
    }
    const secretarias = new Set(lista.map(({ projectId }) => projectId));
    const shells = yield* projects
      .listShells()
      .pipe(Effect.mapError(() => io("Could not read the projects.")));
    for (const shell of shells.toSorted((a, b) => a.id.localeCompare(b.id))) {
      const repositorio = shell.repositoryIdentity?.canonicalKey;
      if (repositorio === undefined || secretarias.has(shell.id)) continue;
      const chave = `repo:${repositorio}`;
      if (!mapa.has(chave)) mapa.set(chave, { type: "project", projectId: shell.id });
    }
    return mapa;
  });

  const lerCopias: JocaMemoria["Service"]["lerCopias"] = Effect.fn("JocaMemoria.lerCopias")(
    function* ({ keys }) {
      yield* acertarComAPasta(false);
      const heads: Array<JocaMemorySyncReadResult["heads"][number]> = [];
      const copies: Array<JocaMemorySyncReadResult["copies"][number]> = [];
      for (const [key, scope] of yield* porChave) {
        if (keys !== undefined && !keys.includes(key)) continue;
        const lugar = yield* lugarDe(scope);
        // A damaged one is left out of this, for its page to say; the others still travel.
        const lido = yield* Effect.option(registoDe(lugar, scope));
        if (Option.isNone(lido)) continue;
        const { registo, porGuardar } = lido.value;
        // Kept, so an edit by hand has one identity however many times it is read.
        if (registo !== null && porGuardar) yield* gravarRegisto(lugar, registo);
        heads.push({ key, id: registo === null ? "" : memoryStateId(registo) });
        if (keys !== undefined && registo !== null) {
          copies.push({ key, facts: registo.facts, aside: registo.aside });
        }
      }
      return { heads, copies };
    },
    cadeado.withPermits(1),
  );

  const receberCopias: JocaMemoria["Service"]["receberCopias"] = Effect.fn(
    "JocaMemoria.receberCopias",
  )(function* ({ copies }) {
    yield* acertarComAPasta(false);
    const conhecidas = yield* porChave;
    const refused: Array<string> = [];
    for (const copia of copies) {
      const scope = conhecidas.get(copia.key);
      if (
        scope === undefined ||
        [...copia.facts, ...copia.aside].some(({ at }) => Number.isNaN(Date.parse(at))) ||
        copia.facts.some(({ since }) => Number.isNaN(Date.parse(since)))
      ) {
        refused.push(copia.key);
        continue;
      }
      const lugar = yield* lugarDe(scope);
      const lido = yield* Effect.option(registoDe(lugar, scope));
      if (Option.isNone(lido)) {
        refused.push(copia.key);
        continue;
      }
      const antes = lido.value.registo;
      const limite = limiteDe(scope);
      const cabe = ({ text }: { readonly text: string | null }) =>
        comprimento(text ?? "") <= limite;
      const compridos = copia.facts
        .filter((facto) => !cabe(facto))
        .map(({ text }) =>
          temSegredo(text ?? "")
            ? "…"
            : Array.from(text ?? "")
                .slice(0, INICIO)
                .join(""),
        );
      const { compridos: _, ...junto } = comCopia(
        antes,
        { facts: copia.facts.filter(cabe), aside: copia.aside.filter(cabe) },
        yield* Clock.currentTimeMillis,
        limite,
      );
      const depois = compridos.length === 0 ? junto : { ...junto, compridos };
      if (antes !== null && memoryStateId(antes) === memoryStateId(depois)) {
        if ((antes.compridos ?? []).join("\n") !== compridos.join("\n")) {
          yield* gravarRegisto(lugar, depois);
        }
        continue;
      }
      yield* gravarMemoria(scope, lugar, depois, antes);
    }
    return { refused };
  }, cadeado.withPermits(1));

  /** Asked by the page, which offers to try again: a folder that did not answer is asked anew. */
  const pastaVista = Effect.gen(function* () {
    const ligacao = yield* lerLigacao;
    if (ligacao === null) return { folder: null };
    const acerto = yield* acertarComAPasta(true);
    const vista = yield* naPasta(ligacao.path, Pasta.verPasta(ligacao.path)).pipe(
      Effect.map((visto): Acerto & { readonly index?: string | null } =>
        visto === null ? { state: "missing" } : { ...acerto, index: visto.index },
      ),
      Effect.catchTags({
        PastaSemResposta: () => Effect.succeed<Acerto>({ state: "no-answer" }),
      }),
      Effect.orElseSucceed((): Acerto => ({ state: "unreadable" })),
    );
    const { registo } = yield* registoDe(yield* lugarDe(GLOBAL), GLOBAL).pipe(
      Effect.orElseSucceed(() => ({ registo: null })),
    );
    // One that looks like a password is asked about once, among the facts left out.
    const gone = (registo?.foraDoFicheiro ?? []).filter(
      ({ text }) => !pareceSegredo(registo)(text),
    );
    return {
      folder: {
        index: null,
        ...vista,
        ...(gone.length === 0 ? {} : { gone }),
        path: ligacao.path,
        mode: ligacao.mode,
        file: Pasta.FICHEIRO_NA_PASTA,
      },
    };
  });

  const lerPasta: JocaMemoria["Service"]["lerPasta"] = pastaVista.pipe(
    cadeado.withPermits(1),
    Effect.withSpan("JocaMemoria.lerPasta"),
  );

  const ligarPasta: JocaMemoria["Service"]["ligarPasta"] = Effect.fn("JocaMemoria.ligarPasta")(
    function* ({ folder }) {
      if (folder === null) {
        yield* fileSystem
          .remove(path.join(partilhada, PASTA_LIGADA), { force: true })
          .pipe(Effect.mapError(() => io("Could not unlink the folder.")));
        return { folder: null };
      }
      const pasta = path.resolve(folder.path);
      const invalida = (detail: string) => new JocaMemoryError({ reason: "invalid", detail });
      if (!path.isAbsolute(folder.path)) {
        return yield* invalida("The folder needs its full path.");
      }
      const daPasta = <A, E>(acao: Effect.Effect<A, E, FileSystem.FileSystem | Path.Path>) =>
        naPasta(pasta, acao, true).pipe(Effect.mapError(() => io("Could not read the folder.")));
      if (!(yield* daPasta(Pasta.pastaExiste(pasta)))) {
        return yield* invalida("There is no folder there.");
      }
      const desdeOsDados = path.relative(config.baseDir, pasta);
      if (!desdeOsDados.startsWith("..") && !path.isAbsolute(desdeOsDados)) {
        return yield* invalida("This folder belongs to the app. Choose one of yours.");
      }
      const lugar = yield* lugarDe(GLOBAL);
      const aqui = yield* lerLugar(lugar, GLOBAL);
      const la = folder.mode === "write" ? yield* daPasta(Pasta.lerFicheiroDaApp(pasta)) : null;
      yield* caberOuFalhar(GLOBAL, [
        ...new Set([...aqui, ...(la === null ? [] : lerEntradas(la))]),
      ]);
      yield* gravarLigacao({
        path: pasta,
        mode: folder.mode,
        ligadaEm: yield* agoraIso,
        espelho: null,
      });
      return yield* pastaVista;
    },
    cadeado.withPermits(1),
  );

  const resolverPasta: JocaMemoria["Service"]["resolverPasta"] = Effect.fn(
    "JocaMemoria.resolverPasta",
  )(function* ({ keep }) {
    const ligacao = yield* lerLigacao;
    // Only an emptied file: any other text there is the person's, and is never written over.
    if (ligacao === null || (yield* acertarComAPasta(true)).state !== "empty") {
      return yield* pastaVista;
    }
    if (keep === "file") {
      const lugar = yield* lugarDe(GLOBAL);
      const { registo } = yield* registoDe(lugar, GLOBAL);
      const vazia = comEntradas(registo, [], {
        quando: yield* Clock.currentTimeMillis,
        limite: limiteDe(GLOBAL),
      });
      if (vazia !== null) yield* gravarNaApp(GLOBAL, lugar, vazia);
    } else {
      yield* gravarLigacao({ ...ligacao, espelho: null });
    }
    return yield* pastaVista;
  }, cadeado.withPermits(1));

  const decidir: JocaMemoria["Service"]["decidir"] = Effect.fn("JocaMemoria.decidir")(function* (
    input,
  ) {
    const antigo = input.scope === undefined ? yield* importado : Option.none();
    const ambitos: ReadonlyArray<JocaMemoryScope> =
      input.scope !== undefined
        ? [input.scope]
        : [
            GLOBAL,
            ...Option.toArray(antigo).map(({ id }) => ({
              type: "assistant" as const,
              assistantId: id,
            })),
          ];
    for (const daFila of ambitos) {
      const { fila: pasta } = yield* lugarDe(daFila);
      const fila = yield* lerFila(pasta);
      const pendente = fila.find((item) => item.id === input.id);
      if (pendente === undefined) continue;
      if (input.approve) {
        const scope = pendente.scope ?? daFila;
        const operacao = operacaoAprovada(
          pendente,
          yield* lerEntradasDe(scope),
          yield* normaisEm(yield* lugarDe(scope)),
        );
        if (Result.isFailure(operacao)) {
          yield* escreverFila(pasta, tirarPendente(fila, input.id));
          return yield* operacao.failure;
        }
        yield* aplicarSemCadeado({ scope, operations: [operacao.success], origem: "owner" });
      }
      // Applying it may have taken others out of this queue.
      yield* escreverFila(pasta, tirarPendente(yield* lerFila(pasta), input.id));
      const chave = chaveDoPendente(pendente, daFila);
      if ((yield* lerEstado).descartadas?.[chave] !== undefined) {
        yield* mudarEstadoSemCadeado("decided", ({ descartadas, ...estado }) => ({
          ...estado,
          descartadas: Object.fromEntries(
            Object.entries(descartadas ?? {}).filter(([outra]) => outra !== chave),
          ),
        }));
      }
      return yield* input.scope === undefined ? vistaAntiga : vistaDe(input.scope);
    }
    return yield* new JocaMemoryError({
      reason: "invalid",
      detail: "This change is no longer waiting for approval.",
    });
  }, cadeado.withPermits(1));

  const proporNaFila: JocaMemoria["Service"]["proporPendentes"] = Effect.fn(
    "JocaMemoria.proporPendentes",
  )(
    function* (propostas) {
      const agora = yield* agoraIso;
      const porMemoria = new Map<string, Array<Proposta>>();
      for (const proposta of propostas) {
        const chave = chaveDe(proposta.scope);
        porMemoria.set(chave, [...(porMemoria.get(chave) ?? []), proposta]);
      }
      // One count for every queue: an old client decides by id alone.
      let contador = 0;
      let aceites = 0;
      for (const [chave, daMemoria] of porMemoria) {
        const { scope } = daMemoria[0]!;
        const lugar = yield* lugarDe(scope);
        const entradas = yield* lerLugar(lugar, scope);
        const fila = yield* lerFila(lugar.fila);
        // The global memory and every project's share a file; the cap is each one's.
        const dela = fila.filter((item) => chaveDoPendente(item, scope) === chave);
        const usados = new Set(fila.map((pendente) => pendente.id));
        const novoId = () => {
          let id = `${agora}-${contador++}`;
          while (usados.has(id)) id = `${agora}-${contador++}`;
          return id;
        };
        const resultado = proporPendentes({
          fila: dela,
          propostas: daMemoria,
          entradas,
          agora,
          novoId,
          eNormal: yield* normaisEm(lugar),
        });
        if (resultado.aceites > 0) {
          yield* escreverFila(lugar.fila, [
            ...fila.filter((item) => !dela.includes(item)),
            ...resultado.fila,
          ]);
        }
        if (resultado.descartadas > 0) {
          yield* mudarEstadoSemCadeado("dropped", (estado) => ({
            ...estado,
            descartadas: {
              ...estado.descartadas,
              [chave]: (estado.descartadas?.[chave] ?? 0) + resultado.descartadas,
            },
          }));
        }
        aceites += resultado.aceites;
      }
      return aceites;
    },
    cadeado.withPermits(1),
    Effect.tapError((cause) => Effect.logWarning("Memory proposals were not queued", { cause })),
  );

  /** What a deleted assistant leaves behind goes on as the person's own chats. */
  const autoridadeDoFio = Effect.fnUntraced(function* (threadId: ThreadId) {
    const autoridade = yield* assistentes.autoridadeDoFio(threadId);
    const assistantId = assistenteDaqui(autoridade);
    if (assistantId === null) return autoridade;
    return yield* assistentes.obter(assistantId).pipe(
      Effect.map(({ state }) => (state === "deleting" ? SEM_AUTORIDADE : autoridade)),
      Effect.catchIf(
        (error) => error.reason === "not-found",
        () => Effect.succeed(SEM_AUTORIDADE),
      ),
    );
  });

  /** A chat's own project, not the folder of an assistant. */
  const projetoDe = (projectId: ProjectId) =>
    assistentes.projetos.pipe(
      Effect.map((ids): ReadonlyArray<JocaMemoryScope> =>
        ids.includes(projectId) ? [] : [{ type: "project", projectId }],
      ),
      // Unreadable: without the project's memory, never with the wrong one.
      Effect.orElseSucceed((): ReadonlyArray<JocaMemoryScope> => []),
    );

  const ambitosDoFio: JocaMemoria["Service"]["ambitosDoFio"] = Effect.fn(
    "JocaMemoria.ambitosDoFio",
  )(
    function* (threadId) {
      const shell = yield* projections.getThreadShell(threadId);
      if (shell === null) return null;
      const autoridade = yield* autoridadeDoFio(threadId);
      const assistantId = assistenteDaqui(autoridade);
      const eBot = shell.bot !== undefined && shell.bot.promotedAt === null;
      return {
        ambitos: [
          GLOBAL,
          ...(yield* projetoDe(shell.projectId)),
          ...(assistantId === null ? [] : [{ type: "assistant" as const, assistantId }]),
        ],
        soPropoe:
          autoridade.tipo === "nenhuma"
            ? eBot || !isListedThreadLineage(shell.lineage)
            : assistantId === null || autoridade.papel === "routine" || autoridade.papel === "bot",
      };
    },
    (effect, threadId) =>
      effect.pipe(
        Effect.catch((cause) =>
          Effect.logWarning("Could not tell which memory a chat uses", { threadId, cause }).pipe(
            Effect.as(null),
          ),
        ),
      ),
  );

  // Read per turn and per completed run; a minute is enough to notice a new home.
  const idDoJoca = yield* Effect.cachedWithTTL(
    projects.getByWorkspaceRoot(casa).pipe(
      Effect.map(Option.map((project) => project.id)),
      Effect.catch((error) =>
        // Before the first ensure the folder is missing, which is not worth a warning.
        error.operation === "normalize-workspace"
          ? Effect.succeedNone
          : Effect.logWarning("Could not look up the JOCA project.", error).pipe(
              Effect.as(Option.none<ProjectId>()),
            ),
      ),
    ),
    "60 seconds",
  );

  const eDoJoca: JocaMemoria["Service"]["eDoJoca"] = (thread) =>
    idDoJoca.pipe(
      Effect.map(
        (id) =>
          Option.isSome(id) &&
          id.value === thread.projectId &&
          isListedThreadLineage(thread.lineage),
      ),
    );

  const eChatDoJoca: JocaMemoria["Service"]["eChatDoJoca"] = Effect.fn("JocaMemoria.eChatDoJoca")(
    function* (threadId) {
      if (Option.isNone(yield* idDoJoca)) return false;
      const shell = yield* projections.getThreadShell(threadId);
      return shell !== null && (yield* eDoJoca(shell));
    },
    (effect, threadId) =>
      effect.pipe(
        Effect.catch((cause) =>
          Effect.logWarning("Could not tell whether a thread is JOCA's chat", {
            threadId,
            cause,
          }).pipe(Effect.as(false)),
        ),
      ),
  );

  const nada = { texto: "", confirmar: Effect.void };

  const chaveDaLigacao = ({ path: onde, mode }: Pasta.Ligacao) => `${mode}:${onde}`;
  let ultimoBloco = { ligacao: "", bloco: "" };

  const acertarSkillsDe = (assistantId: AssistantId) =>
    skills
      .espelhar(assistantId)
      .pipe(
        Effect.catch((cause) =>
          Effect.logWarning("The assistant's skills were not copied for Claude", { cause }),
        ),
      );
  const acertarSkills: JocaMemoria["Service"]["acertarSkills"] = Effect.fn(
    "JocaMemoria.acertarSkills",
  )(
    function* (threadId) {
      const assistantId = assistenteDaqui(yield* autoridadeDoFio(threadId));
      if (assistantId !== null) yield* acertarSkillsDe(assistantId);
    },
    Effect.catch((cause) => Effect.logWarning("Could not tell whose skills these are", { cause })),
  );

  const paraTurno: JocaMemoria["Service"]["paraTurno"] = Effect.fn("JocaMemoria.paraTurno")(
    function* (input) {
      const threadId = input.thread.id;
      const autoridade = yield* autoridadeDoFio(threadId);
      const assistantId = assistenteDaqui(autoridade);
      const assistente =
        assistantId === null
          ? null
          : {
              papel: autoridade.tipo === "assistente" ? autoridade.papel : "other",
              pasta: yield* assistentes.secretaria(assistantId),
              ...(yield* assistentes.obter(assistantId)),
            };
      const agora = yield* Clock.currentTimeMillis;
      const estado = yield* lerEstado;
      // JOCA: JOCA-V2 — an unreadable office must not cost the memory.
      const escritorio =
        assistente === null
          ? []
          : yield* lerEscritorio(assistente.pasta).pipe(
              Effect.provideService(FileSystem.FileSystem, fileSystem),
              Effect.provideService(Path.Path, path),
              Effect.catch((cause) =>
                Effect.logWarning("JOCA office skipped for this turn", { cause }).pipe(
                  Effect.as([]),
                ),
              ),
            );
      // JOCA: PROATIVIDADE — without settings, no set-up block.
      const settings = Option.isNone(definicoes)
        ? undefined
        : yield* definicoes.value.getSettings.pipe(Effect.orElseSucceed(() => undefined));
      const proatividade =
        assistente === null ? undefined : (assistente.proactivity ?? settings?.jocaProactivity);
      const nivel = proatividade?.level;
      const ligacao = yield* lerLigacao;
      const entregar = precisaDeEntrega({
        sessaoNova: input.sessaoNova,
        sessao: input.sessao,
        estadoDoChat: estado.chats[threadId],
        agora,
        escritorioAtualizadoEm: maisTarde(
          atualizadoEm(escritorio),
          ligacao === null ? null : Date.parse(ligacao.ligadaEm),
        ),
        ...(nivel === undefined ? {} : { proatividade: nivel }),
      });
      if (!entregar) return nada;
      // Its skills may have been edited by hand since the last session.
      if (assistente !== null) yield* acertarSkillsDe(assistente.id);
      yield* acertarComAPasta(false).pipe(cadeado.withPermits(1));
      const blocoPasta =
        ligacao === null
          ? ""
          : yield* naPasta(ligacao.path, Pasta.blocoDaPasta(ligacao)).pipe(
              Effect.tap((bloco) =>
                Effect.sync(() => {
                  ultimoBloco = { ligacao: chaveDaLigacao(ligacao), bloco };
                }),
              ),
              Effect.catch((cause) =>
                Effect.logWarning("The linked folder was not read", { cause }).pipe(
                  Effect.as(
                    ultimoBloco.ligacao === chaveDaLigacao(ligacao) && ultimoBloco.bloco !== ""
                      ? `${ultimoBloco.bloco}\nA pasta não respondeu agora: isto é o que lá estava da última vez.`
                      : "",
                  ),
                ),
              ),
            );
      const global = yield* lerVistas(GLOBAL);
      const [doProjeto] = yield* projetoDe(input.thread.projectId);
      const projeto = doProjeto === undefined ? null : yield* lerVistas(doProjeto);
      const desligadas = settings?.disabledSkills ?? [];
      const blocoSkills = blocoDasSkills({
        proprias:
          assistente === null
            ? []
            : yield* skills
                .ler(assistente.id)
                .pipe(
                  Effect.catch((cause) =>
                    Effect.logWarning("The assistant's skills were not listed", { cause }).pipe(
                      Effect.as([]),
                    ),
                  ),
                ),
        desligadas,
      });
      if (
        assistente === null &&
        global.length === 0 &&
        (projeto ?? []).length === 0 &&
        blocoPasta === "" &&
        blocoSkills === ""
      ) {
        return nada;
      }
      const notas =
        assistente === null
          ? []
          : yield* lerVistas({ type: "assistant", assistantId: assistente.id });
      const texto = (nome: string) => escritorio.find((f) => f.nome === nome)?.texto ?? "";
      const blocoEscritorio =
        assistente === null
          ? ""
          : montarBlocoEscritorio({
              pasta: assistente.pasta,
              instrucoes: texto("INSTRUCOES.md"),
              preferencias: texto("PREFERENCIAS.md"),
            });
      // JOCA: LIMPO
      const dia = diaLocal(agora);
      const blocoConfiguracao =
        assistente?.papel !== "main" ||
        settings === undefined ||
        proatividade === undefined ||
        estado.chats[threadId]?.configuracaoEm === dia
          ? ""
          : blocoDaConfiguracao(
              porConfigurar({
                proatividade,
                silencio: jocaPersonSettings(settings.jocaPerson).jocaQuietHours,
                preferenciasVazias: preferenciasPorPreencher(texto("PREFERENCIAS.md")),
              }),
            );
      return {
        texto: [
          blocoEscritorio,
          // JOCA: PROATIVIDADE
          nivel === undefined ? "" : blocoDaProatividade(nivel),
          // JOCA: LIMPO
          blocoConfiguracao,
          montarBloco({
            threadId,
            dia,
            assistente:
              assistente === null
                ? null
                : {
                    nome: assistente.name,
                    notas,
                    porConta: assistente.papel === "bot" || assistente.papel === "routine",
                    permanente: assistente.papel === "main",
                    herdado: perfilDaPasta(assistente.pasta) === "herdado",
                  },
            global,
            projeto,
          }),
          blocoPasta,
          blocoSkills,
        ]
          .filter((parte) => parte !== "")
          .join("\n\n"),
        confirmar: mudarChat("delivered", threadId, (chat, quando) => ({
          ...chat,
          entregueEm: quando,
          ...(input.sessao === undefined ? {} : { sessao: input.sessao }),
          ...(nivel === undefined ? {} : { proatividade: nivel }),
          // JOCA: LIMPO
          ...(blocoConfiguracao === "" ? {} : { configuracaoEm: dia }),
        })).pipe(Effect.asVoid),
      };
    },
    (effect, input) =>
      effect.pipe(
        Effect.catch((cause) =>
          Effect.logWarning("JOCA memory skipped for this turn", {
            threadId: input.thread.id,
            cause,
          }).pipe(Effect.as(nada)),
        ),
        // JOCA: MEM — a defect in the memory must not cost the turn either (a partial ProjectService made thread handoff fail).
        Effect.catchDefect((cause) =>
          Effect.logWarning("JOCA memory skipped for this turn", {
            threadId: input.thread.id,
            cause,
          }).pipe(Effect.as(nada)),
        ),
      ),
  );

  const marcarCompactacao: JocaMemoria["Service"]["marcarCompactacao"] = (threadId) =>
    mudarChat("compaction", threadId, (chat, agora) => ({ ...chat, compactadoEm: agora })).pipe(
      Effect.asVoid,
    );

  const contarMensagemDoDono: JocaMemoria["Service"]["contarMensagemDoDono"] = Effect.fn(
    "JocaMemoria.contarMensagemDoDono",
  )(function* (threadId, runId) {
    let porRever: ReadonlyArray<RunId> = [];
    const gravado = yield* mudarChat("count", threadId, (chat) => {
      porRever = chat.porRever.includes(runId)
        ? chat.porRever
        : [...chat.porRever, runId].slice(-MAXIMO_POR_REVER);
      return { ...chat, porRever };
    });
    return gravado ? porRever : [];
  });

  const tirarPorRever: JocaMemoria["Service"]["tirarPorRever"] = Effect.fn(
    "JocaMemoria.tirarPorRever",
  )(function* (threadId) {
    let porRever: ReadonlyArray<RunId> = [];
    const gravado = yield* mudarChat("take", threadId, (chat) => {
      porRever = chat.porRever;
      return { ...chat, porRever: [] };
    });
    return gravado ? porRever : [];
  });

  const chatsPorRever: JocaMemoria["Service"]["chatsPorRever"] = lerEstado.pipe(
    Effect.map(({ chats }) =>
      Object.entries(chats)
        .filter(([, { porRever }]) => porRever.length > 0)
        .map(([id, { tocadoEm }]) => ({
          threadId: ThreadId.make(id),
          tocadoEm: tocadoEm === undefined ? 0 : Date.parse(tocadoEm),
        })),
    ),
  );

  const registarRevisao: JocaMemoria["Service"]["registarRevisao"] = (review, ambitos) =>
    mudarEstado("review", (estado) => ({
      ...estado,
      revisoes: {
        ...estado.revisoes,
        ...Object.fromEntries(ambitos.map((scope) => [chaveDe(scope), review])),
      },
    })).pipe(Effect.asVoid);

  // JOCA: JOCA-V2
  /** Without an id, the imported assistant's folder, or where it would be. */
  const secretariaDe = (assistantId: AssistantId | undefined) =>
    (assistantId === undefined
      ? assistentes.importado.pipe(
          Effect.map(Option.match({ onNone: () => casa, onSome: ({ pasta }) => pasta })),
        )
      : assistentes.secretaria(assistantId)
    ).pipe(
      Effect.mapError(
        (error) =>
          new JocaOfficeError({
            reason: error.reason === "not-found" ? "invalid" : "io",
            detail: error.detail,
          }),
      ),
    );

  const escritorioEm = (pasta: string) =>
    lerEscritorio(pasta).pipe(
      Effect.map((ficheiros): JocaOfficeSnapshot => ({
        folder: pasta,
        files: ficheiros.map(paraContrato),
        maxLength: JOCA_OFFICE_MAX_LENGTH,
      })),
      Effect.provideService(FileSystem.FileSystem, fileSystem),
      Effect.provideService(Path.Path, path),
      Effect.mapError(
        // oxlint-disable-next-line t3code/require-error-cause -- JOCA: wire error with no cause field; the detail says what failed
        () => new JocaOfficeError({ reason: "io", detail: "Could not read the office files." }),
      ),
    );

  const lerEscritorioDe: JocaMemoria["Service"]["lerEscritorio"] = Effect.fn(
    "JocaMemoria.lerEscritorio",
  )(function* (assistantId) {
    return yield* escritorioEm(yield* secretariaDe(assistantId));
  });

  const gravarEscritorio: JocaMemoria["Service"]["gravarEscritorio"] = Effect.fn(
    "JocaMemoria.gravarEscritorio",
  )(function* (input) {
    const pasta = yield* secretariaDe(input.assistantId);
    yield* gravarNoEscritorio(pasta, input.name, input.content, {
      revisao: input.readRevision,
      em: input.readUpdatedAt,
    }).pipe(
      Effect.provideService(FileSystem.FileSystem, fileSystem),
      Effect.provideService(Path.Path, path),
      Effect.mapError((cause) =>
        cause === "nome" || cause === "tamanho"
          ? new JocaOfficeError({
              reason: "invalid",
              detail:
                cause === "nome"
                  ? "Only INSTRUCOES.md and PREFERENCIAS.md can be written."
                  : `The file is longer than ${JOCA_OFFICE_MAX_LENGTH} characters.`,
            })
          : cause === "mudou"
            ? new JocaOfficeError({ reason: "conflict", detail: "It changed on another device." })
            : new JocaOfficeError({ reason: "io", detail: `Could not write ${input.name}.` }),
      ),
    );
    return yield* escritorioEm(pasta);
  });

  return JocaMemoria.of({
    ler,
    lerAmbito,
    ambitosDoFio,
    aplicar,
    tirarGuardado,
    desfazer,
    historico,
    repor,
    apagarVersao,
    naoESegredo,
    perguntar,
    destruidos,
    limparSegredos,
    aEspera,
    lerCopias,
    receberCopias,
    lerPasta,
    ligarPasta,
    resolverPasta,
    largarPorJuntar,
    adotarDoDono,
    decidir,
    proporPendentes: proporNaFila,
    eChatDoJoca,
    eDoJoca,
    paraTurno,
    marcarCompactacao,
    contarMensagemDoDono,
    tirarPorRever,
    chatsPorRever,
    acertarSkills,
    registarRevisao,
    lerEscritorio: lerEscritorioDe,
    gravarEscritorio,
  });
});

export const layer = Layer.effect(JocaMemoria, make).pipe(
  Layer.provide([JocaAssistentes.layer, JocaSkills.layer]),
);
