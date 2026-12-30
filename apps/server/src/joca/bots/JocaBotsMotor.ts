import {
  CommandId,
  eChatDoBot,
  type EnvironmentId,
  JOCA_PROACTIVITY_DEFAULT,
  JocaBotError,
  type JocaBotsHeld,
  MessageId,
  type OrchestrationV2BotOrigin,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2ThreadShell,
  RUN_STOPPED_BY_USER_REASON,
  type RunId,
  type ThreadId,
  jocaPersonSettings,
} from "@t3tools/contracts";
import { botOcupado, oQueFicouLigado } from "@t3tools/shared/jocaBots";
import { backgroundWorkHoldsCompletion } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import { emSilencio } from "@t3tools/shared/jocaSilencio";
import { formatThreadLink } from "@t3tools/shared/threadLinks";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerEnvironment from "../../environment/ServerEnvironment.ts";
import * as Orchestrator from "../../orchestration-v2/Orchestrator.ts";
import { ThreadManagementService } from "../../orchestration-v2/ThreadManagementService.ts";
import * as PeerLinks from "../../peer/PeerLinks.ts";
import * as PeerMcpClient from "../../peer/PeerMcpClient.ts";
import { forkParked } from "../../serverActivation.ts";
import * as ServerSettings from "../../serverSettings.ts";
import { JOCA_CHEFE_PARADO_MIN, JOCA_CHEFE_VARREDURA } from "../assistente/chefe/tipos.ts";
import * as JocaAvisos from "../assistente/rotinas/avisos/JocaAvisos.ts";
import type { AvisoNovo } from "../assistente/rotinas/tipos.ts";
import {
  avisosDaVigia,
  comOPedido,
  lidoDaShell,
  type MudancaNaVigia,
  type TrabalhadorLido,
} from "../assistente/rotinas/verificacoes/trabalhadores.ts";
import { JocaAssistentes } from "../assistentes/JocaAssistentes.ts";
import { proatividadeDoFio } from "../assistentes/proatividade.ts";
import {
  definirAoRetomar,
  emEsperaDaReposicao,
  estadoDoFio,
  tudoParado,
} from "../copias/espera.ts";
import { botsPorEntregar, pedidoDeRotina } from "./consulta.ts";
import { JOCA_BOT_PREFIXO } from "./JocaBots.ts";
import { definirParar, type EstadoNoPar, EstadosNoPar } from "./mcp.ts";
import {
  arrumarNoPar,
  definirArquivar,
  definirNoutrasMaquinas,
  lerNoPar,
  pararNoPar,
  pedirAoPar,
  semEssaFerramenta,
} from "./noPar.ts";
import { execucaoEm } from "./pedidos.ts";
import {
  type BotRemoto,
  JocaBotsRemotos,
  mesmoBot,
  porAcabarFora,
  type PorConfirmar,
} from "./remotos.ts";
import {
  definirResolvido,
  type Desfecho,
  eDesfecho,
  resultadosDoBot,
  resolvido,
  textoFinal,
} from "./resultado.ts";
import { guardarRetidos, type Retido } from "./retidos.ts";

const PEER_LOTE = 50;
const HORA_MS = 3_600_000;
const DIA_MS = 24 * HORA_MS;
/**
 * A remote bot with nothing left to do and nothing new for this long is no longer followed. One at
 * work on a machine silent for as long is given up on, and the person told.
 */
const REMOTO_VALIDADE_MS = 72 * HORA_MS;
/** As long as closed notices are kept: they are the only record of a result given as a notice. */
const RESULTADO_VALIDADE_MS = 30 * DIA_MS;
/** A launch still without a reply after this has lost it. */
const LANCAMENTO_ESPERA_MS = 10 * 60_000;
/** Bots that end within this of each other reach their launcher in one message. */
const JUNTAR = "3 seconds";
const POR_MENSAGEM = 10;
const TENTATIVAS = 3;

type Motivo = JocaBotsHeld["bots"][number]["reason"];

type Janela = readonly [de: string, ate: string];

/** What to add to a time of a linked machine to have it by the clock here: no less, no more. */
interface Relogio {
  readonly deMs: number;
  readonly ateMs: number;
}

interface Resultado {
  readonly launcherThreadId: ThreadId;
  readonly ofAssistant: boolean;
  /** Null: this machine. */
  readonly environmentId: EnvironmentId | null;
  readonly threadId: ThreadId;
  readonly title: string;
  readonly runId: RunId;
  readonly outcome: Desfecho;
  readonly pedidaEm: string;
  /** When its launcher asked for each thing it answers, by the clock here: at some point in each. */
  readonly pedidasAqui: ReadonlyArray<Janela>;
  readonly paradoPelaPessoa: boolean;
  /** The bot became a chat, so this is the last thing its launcher gets from it. */
  readonly promovido: boolean;
  /** What the bot left running, such as a dev server. */
  readonly ligado: ReadonlyArray<string>;
  /** Null: another machine has it, and did not send it along. */
  readonly texto: Effect.Effect<string | null>;
  readonly lido: TrabalhadorLido;
}

const chaveDe = ({
  environmentId,
  threadId,
  runId,
}: Pick<Resultado, "environmentId" | "threadId" | "runId">) =>
  `${environmentId === null ? "" : `${environmentId}:`}${threadId}:${runId}`;

const seguro = (texto: string) => (texto.trim() === "" ? "Bot" : texto);

/** Run ids end in their ordinal, so a later turn is told apart also on another machine. */
const ordemDe = (runId: RunId) => Number(/:(\d+)$/.exec(runId)?.[1] ?? Number.NaN);

/**
 * Kept in a delivery's receipt beside its runs, before the turn's ordinal: which requests of its
 * launcher it answered.
 */
const marcasDosPedidos = ({
  environmentId,
  threadId,
  pedidaEm,
  pedidasAqui,
}: Pick<Resultado, "environmentId" | "threadId" | "pedidaEm" | "pedidasAqui">) =>
  // Another machine names only the oldest request; the times here are not its own.
  (environmentId === null ? pedidasAqui.map(([em]) => em) : [pedidaEm]).map(
    (em) => `pedida:${environmentId ?? ""}:${threadId}@${em}@`,
  );

/**
 * Hands each bot's results to the chat that launched it, once per run. The stored state decides,
 * not the event: the sweep finds what a restart lost, and the receipt names every run it carried.
 */
export const make = Effect.gen(function* () {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const threads = yield* ThreadManagementService;
  const sql = yield* SqlClient.SqlClient;
  const avisos = yield* JocaAvisos.JocaAvisos;
  const settings = yield* ServerSettings.ServerSettingsService;
  const remotos = yield* JocaBotsRemotos;
  const aqui = yield* (yield* ServerEnvironment.ServerEnvironment).getEnvironmentId;
  // Required, so a server put together without one of them does not compile.
  const links = yield* PeerLinks.PeerLinks;
  const cliente = yield* PeerMcpClient.PeerMcpClient;
  const assistentes = Option.some(yield* JocaAssistentes);
  /** Runs and requests already dealt with, so a sweep does not look their receipts up again. */
  const tratados = new Set<string>();
  /** Bots with nothing owed, by the state that was seen in. */
  const emDia = new Map<ThreadId, string>();
  const entregasDaRotina = new Map<ThreadId, ReadonlyArray<number>>();
  const porJuntar = new Set<ThreadId>();
  // Two deliveries at once could each put the same run in a different message.
  const cadeado = Semaphore.makeUnsafe(1);
  const cadeadoDosRemotos = Semaphore.makeUnsafe(1);

  const lembrar = (chave: string) => {
    if (tratados.size >= 5_000) tratados.clear();
    tratados.add(chave);
  };

  /** A closed notice stays a while, so the same news is not given again after a restart. */
  const jaAvisado = (id: string) =>
    avisos.todos.pipe(Effect.map((lista) => lista.some((aviso) => aviso.id === id)));

  /** Whether the person has the news, now or from before. */
  const avisar = Effect.fnUntraced(function* (chave: string, novos: ReadonlyArray<AvisoNovo>) {
    const id = `${JOCA_BOT_PREFIXO}${chave}`;
    if (yield* jaAvisado(id)) return true;
    return yield* Effect.forEach(novos, (aviso) => avisos.criar({ ...aviso, chave: id }), {
      discard: true,
    }).pipe(
      Effect.as(true),
      Effect.catch((cause) =>
        Effect.logWarning("Could not warn about a bot", { cause }).pipe(Effect.as(false)),
      ),
    );
  });
  const avisarPessoa = (chave: string, aviso: Pick<AvisoNovo, "title" | "body" | "target">) =>
    avisar(chave, [
      {
        ...aviso,
        kind: "needsYou",
        urgent: false,
        source: { type: "workers" },
        title: aviso.title.slice(0, 120),
      },
    ]);
  const avisarMudanca = (chave: string, mudanca: MudancaNaVigia) =>
    comOPedido([mudanca]).pipe(
      Effect.provideService(ThreadManagementService, threads),
      Effect.flatMap((mudancas) => avisar(chave, avisosDaVigia(mudancas))),
    );

  const avisosDoFim = (resultado: Resultado) =>
    avisosDaVigia([
      {
        tipo: resultado.outcome === "completed" ? "acabou" : "erro",
        fio: resultado.lido,
        repetido: false,
        minutos: 0,
      },
    ]);

  /** For a result that cannot reach its launcher: what happened, and where the work is. */
  const avisarSemEntrega = (resultado: Resultado, porque: string) =>
    avisar(
      `fim:${chaveDe(resultado)}`,
      avisosDoFim(resultado).map((aviso) => ({
        ...aviso,
        kind: "needsYou" as const,
        body: `${aviso.body}\n${porque} O resultado está no chat do bot.`,
      })),
    );

  /**
   * The attempts to hand over what `trecho` names, and whether each got there. A restart can cancel
   * the turn a result started before the model read it: an accepted receipt and nobody told.
   */
  const entregasDe = (trecho: string, launcherThreadId: ThreadId) =>
    // One message can carry several runs, so its id lists them.
    sql<{ readonly id: string; readonly feita: number }>`
      SELECT command_id AS "id", (status = 'accepted' AND NOT EXISTS (
        SELECT 1 FROM orchestration_v2_projection_runs AS runs
        JOIN orchestration_v2_projection_turn_items AS items ON items.run_id = runs.run_id
        WHERE runs.thread_id = ${launcherThreadId} AND runs.status = 'cancelled'
          AND json_extract(runs.payload_json, '$.startedAt') IS NULL
          AND json_extract(runs.payload_json, '$.userMessageId') = 'message:' || command_id
          AND items.type = 'system_notice' AND items.turn_item_id LIKE '%:signal:server-recovery'
      )) AS "feita"
      FROM orchestration_command_receipts
      WHERE command_id >= ${JOCA_BOT_PREFIXO} AND command_id < ${`${JOCA_BOT_PREFIXO}\u{10FFFF}`}
        AND command_type = 'message.dispatch'
        AND instr('|' || substr(command_id, ${JOCA_BOT_PREFIXO.length + 1}) || '|', ${trecho}) > 0
    `;

  /**
   * Whether a later turn of the bot already answered every request this one answers. A rewind, or
   * events gone after a day, can put an earlier turn back as the answer, which is no news.
   */
  const ultrapassado = Effect.fnUntraced(function* (resultado: Resultado) {
    const marcas = marcasDosPedidos(resultado);
    for (const marca of marcas) {
      const linhas = yield* entregasDe(`|${marca}`, resultado.launcherThreadId);
      const depois = linhas.some(
        ({ id, feita }) =>
          feita === 1 &&
          id
            .split("|")
            .some(
              (parte) =>
                parte.startsWith(marca) &&
                Number(parte.slice(marca.length)) > ordemDe(resultado.runId),
            ),
      );
      if (!depois) return false;
    }
    return marcas.length > 0;
  });

  const jaEntregue = Effect.fnUntraced(function* (
    resultado: Pick<Resultado, "environmentId" | "threadId" | "runId" | "launcherThreadId">,
  ) {
    const chave = chaveDe(resultado);
    if (tratados.has(chave)) return true;
    const entregue =
      (yield* entregasDe(`|${chave}|`, resultado.launcherThreadId)).some(
        ({ feita }) => feita === 1,
      ) || (yield* jaAvisado(`${JOCA_BOT_PREFIXO}fim:${chave}`));
    if (entregue) lembrar(chave);
    return entregue;
  });
  definirResolvido((resultado) => jaEntregue({ ...resultado, environmentId: null }));
  definirArquivar((bot) => arrumarNoPar(cliente, aqui, bot, "archive"));
  definirNoutrasMaquinas(
    Effect.fn("JocaBotsMotor.noutrasMaquinas")(
      function* (threadIds) {
        const abaixo = yield* Effect.forEach(threadIds, (id) => threads.botsBelow(id));
        const lancadores = new Set([...threadIds, ...abaixo.flat().map((bot) => bot.id)]);
        const bots = (yield* remotos.listar).filter((bot) => lancadores.has(bot.launcherThreadId));
        return {
          bots: bots.map(({ environmentId, threadId, working }) => ({
            environmentId,
            threadId,
            working: working !== false,
          })),
          machines: (yield* links.list).map(({ environmentId, status }) => ({
            environmentId,
            reachable: status === "reachable",
          })),
        };
      },
      Effect.catch((cause) =>
        Effect.logWarning("Could not list the bots of a chat on linked machines", { cause }).pipe(
          Effect.andThen(
            Effect.fail(new JocaBotError({ reason: "io", detail: "Could not list the bots." })),
          ),
        ),
      ),
    ),
  );
  definirParar(
    Effect.fn("JocaBotsMotor.parar")(function* (threadId) {
      const abaixo = yield* threads.botsBelow(threadId);
      const todos = new Set([threadId, ...abaixo.map((bot) => bot.id)]);
      const fora = (yield* remotos.listar).filter(
        (bot) => todos.has(bot.launcherThreadId) && bot.working !== false,
      );
      // From the top down, so the end of one below does not start the one above again.
      for (const id of todos) {
        const shell = yield* threads.getThreadShell(id);
        if (shell === null) continue;
        // One only waiting for a bot below would wake with the news of that one being stopped.
        const deBaixo = yield* threads.botsBelow(id);
        const espera =
          deBaixo.some(botOcupado) ||
          [shell, ...deBaixo].some((dono) => fora.some((bot) => bot.launcherThreadId === dono.id));
        const aMeio = espera || botOcupado(shell);
        if (!(aMeio || oQueFicouLigado(shell).length > 0)) continue;
        yield* threads.dispatch({
          type: "thread.stop",
          commandId: CommandId.make(
            `${JOCA_BOT_PREFIXO}parar:${id}:${DateTime.toEpochMillis(yield* DateTime.now)}`,
          ),
          threadId: id,
          reason: RUN_STOPPED_BY_USER_REASON,
          // One that had already answered only has what it left running turned off: its answer is
          // still owed, so the stop does not read as the person cutting it short.
          ...(aMeio || shell.bot === undefined
            ? {}
            : {
                stoppedBy: {
                  threadId: shell.bot.launcher.threadId,
                  ...(shell.bot.launcher.environmentId === null
                    ? {}
                    : { environmentId: shell.bot.launcher.environmentId }),
                },
              }),
        });
      }
      yield* Effect.forEach(fora, (bot) => pararNoPar(cliente, aqui, bot), { discard: true });
    }),
  );

  /** An assistant's bot that only a routine asked for something: the person is not waiting for it. */
  const daRotina = Effect.fnUntraced(function* (resultado: Resultado) {
    if (!resultado.ofAssistant) return false;
    for (const janela of resultado.pedidasAqui) {
      if (!(yield* pedidoDeRotina(sql, resultado.launcherThreadId, janela))) return false;
    }
    return true;
  });

  /**
   * For what a routine asked for. The proactivity setting, the quiet hours and the hourly limit are
   * about work nobody is waiting for: what the person asked for always goes back to its chat.
   */
  const comoEntregar = Effect.fn("JocaBotsMotor.comoEntregar")(function* (
    resultado: Resultado,
    agora: DateTime.Utc,
  ) {
    const atual = yield* settings.getSettings.pipe(Effect.option);
    const proatividade =
      (yield* proatividadeDoFio(assistentes, resultado.launcherThreadId)) ??
      (Option.isSome(atual) ? atual.value.jocaProactivity : JOCA_PROACTIVITY_DEFAULT);
    const correuBem = resultado.outcome === "completed";
    if (
      proatividade.level === "passive" ||
      !(correuBem ? proatividade.wakeOnWorkerDone : proatividade.wakeOnWorkerBlocked)
    ) {
      return "aviso";
    }
    if (
      Option.isSome(atual) &&
      emSilencio(
        DateTime.toDateUtc(agora),
        jocaPersonSettings(atual.value.jocaPerson).jocaQuietHours,
        jocaPersonSettings(atual.value.jocaPerson).jocaQuietTimeZone ?? JocaAvisos.fusoDoServidor(),
      )
    ) {
      return "quiet-hours";
    }
    const agoraMs = DateTime.toEpochMillis(agora);
    const recentes = (entregasDaRotina.get(resultado.launcherThreadId) ?? []).filter(
      (em) => agoraMs - em < HORA_MS,
    );
    entregasDaRotina.set(resultado.launcherThreadId, recentes);
    return recentes.length >= proatividade.maxProactivePerHour ? "hourly-limit" : "chat";
  });

  const escrever = Effect.fnUntraced(function* (resultado: Resultado) {
    const { environmentId, threadId, outcome } = resultado;
    const texto = yield* resultado.texto;
    const link = formatThreadLink(
      { environmentId: environmentId ?? aqui, threadId },
      resultado.title,
    );
    const ler = `t3_thread_read threadId ${threadId}${environmentId === null ? "" : ` environmentId ${environmentId}`}`;
    return [
      resultado.paradoPelaPessoa
        ? `The user stopped your bot ${link}. Do not launch it again unless they ask.`
        : `Your bot ${link} ended: ${outcome}.`,
      resultado.promovido
        ? " It is now a chat of its own, at that link, and nothing more comes back from it."
        : "",
      texto === null
        ? ` Read its answer with ${ler}.`
        : texto === ""
          ? ` It left no final answer. Read it with ${ler}.`
          : ` Its answer, up to 4000 characters; the rest is in ${ler}:\n\n${texto}`,
      resultado.ligado.length === 0
        ? ""
        : `\n\nLeft running: ${resultado.ligado.join(", ").slice(0, 500)}. The user can stop it from the list of bots.`,
    ].join("");
  });

  const temRotina = (threadId: ThreadId) =>
    sql`
      SELECT 1 FROM scheduled_tasks
      WHERE thread_id = ${threadId} AND assistant_id IS NOT NULL
        AND assistant_delivery IS NOT 'message'
    `.pipe(Effect.map((rows) => rows.length > 0));

  /** Why a launcher takes no more results; null while it does. A routine still runs in an archived chat. */
  const lancadorFora = Effect.fnUntraced(function* (launcherThreadId: ThreadId) {
    const lancador = yield* threads.getThreadShell(launcherThreadId);
    if (lancador === null || lancador.deletedAt !== null) {
      return { em: lancador?.deletedAt ?? null, porque: "O chat que o lançou foi apagado." };
    }
    if (lancador.archivedAt === null) return null;
    const usado = yield* sql`
      SELECT 1 FROM scheduled_tasks WHERE thread_id = ${launcherThreadId} AND enabled = 1
    `;
    return usado.length > 0
      ? null
      : { em: lancador.archivedAt, porque: "O chat que o lançou está arquivado." };
  });

  /** A damaged chat never takes a result again; a database that only failed now is asked again. */
  const ilegivel = (threadId: ThreadId) =>
    threads.getThreadShell(threadId).pipe(
      Effect.as(false),
      Effect.catch((cause) =>
        threads
          .getShellSnapshot({ threadIds: [threadId] })
          .pipe(
            Effect.flatMap(({ unreadableThreads = 0 }) =>
              unreadableThreads > 0 ? Effect.succeed(true) : Effect.fail(cause),
            ),
          ),
      ),
    );

  /** All results for one launcher. Those held back stay owed, and are shown as such. */
  const entregar = Effect.fn("JocaBotsMotor.entregar")(function* (
    launcherThreadId: ThreadId,
    todos: ReadonlyArray<Resultado>,
  ) {
    const porEntregar: Array<Resultado> = [];
    for (const resultado of todos) {
      if (yield* jaEntregue(resultado)) continue;
      if (yield* ultrapassado(resultado)) lembrar(chaveDe(resultado));
      else porEntregar.push(resultado);
    }
    const retidos: Array<Retido> = [];
    const reter = (resultado: Resultado, reason: Motivo) => {
      const { environmentId, threadId } = resultado;
      retidos.push({ launcherThreadId, environmentId, threadId, reason });
    };
    const semEntrega = Effect.fnUntraced(function* (resultado: Resultado, porque: string) {
      if (yield* avisarSemEntrega(resultado, porque)) lembrar(chaveDe(resultado));
    });
    const enviar: Array<Resultado> = [];
    const contam = new Set<Resultado>();
    const agora = yield* DateTime.now;
    const agoraMs = DateTime.toEpochMillis(agora);
    if (porEntregar.length > 0 && (yield* ilegivel(launcherThreadId))) {
      for (const resultado of porEntregar) {
        yield* semEntrega(resultado, "Não consigo ler o chat que o lançou.");
      }
      return guardarRetidos(todos, []);
    }
    if (porEntregar.length > 0) {
      const fora = yield* lancadorFora(launcherThreadId);
      const lancador = yield* threads.getThreadShell(launcherThreadId);
      const mudanca = lancador?.handoff;
      // Stopping a bot stops those under it too: telling it so would only start it again.
      const paradoTambem =
        lancador !== null &&
        eChatDoBot(lancador) &&
        lancador.activeRunId === null &&
        lancador.latestRunStopRequested === true;
      for (const resultado of porEntregar) {
        if (paradoTambem && resultado.paradoPelaPessoa) lembrar(chaveDe(resultado));
        else if (paradoTambem) yield* semEntrega(resultado, "O bot que o lançou foi parado.");
        // Deleting a chat stops its bots, and the person was told so before doing it.
        else if (
          (lancador === null || lancador.deletedAt !== null) &&
          // One stopped while it waited for another ended its turn as completed.
          (resultado.paradoPelaPessoa ||
            resultado.outcome === "interrupted" ||
            resultado.outcome === "cancelled")
        ) {
          lembrar(chaveDe(resultado));
        } else if (fora !== null) yield* semEntrega(resultado, fora.porque);
        else if (mudanca?.state === "departed") {
          yield* semEntrega(resultado, `O chat que o lançou continua em ${mudanca.label}.`);
        } else if (mudanca?.state === "departing") reter(resultado, "chat-moving");
        else {
          const rotina = yield* daRotina(resultado);
          const modo = rotina ? yield* comoEntregar(resultado, agora) : "chat";
          if (modo === "aviso") {
            if (yield* avisar(`fim:${chaveDe(resultado)}`, avisosDoFim(resultado))) {
              lembrar(chaveDe(resultado));
            }
          } else if (modo === "chat") {
            enviar.push(resultado);
            if (rotina) contam.add(resultado);
          } else reter(resultado, modo);
        }
      }
    }
    // The run that launched each one, so the wake goes on with that request: two requests never
    // share a message. In a chat, what routines asked for goes together, so it counts once for the
    // hourly limit, and any of those runs says whose it is.
    const { runs } =
      enviar.length === 0
        ? { runs: [] }
        : yield* threads.getThreadRecords(launcherThreadId, ["runs"]);
    const lancadoPor = ({ pedidasAqui }: Resultado) => {
      const quem = new Set(pedidasAqui.flat().map((pedida) => execucaoEm(runs, pedida)));
      return quem.size === 1 ? [...quem][0] : undefined;
    };
    const shellDoLancador = yield* threads.getThreadShell(launcherThreadId);
    const paraUmBot = shellDoLancador !== null && eChatDoBot(shellDoLancador);
    const grupos = [
      ...Map.groupBy(enviar, (resultado) =>
        !paraUmBot && contam.has(resultado) ? "rotina" : lancadoPor(resultado),
      ).values(),
    ];
    const partes = grupos.flatMap((grupo) =>
      Array.from({ length: Math.ceil(grupo.length / POR_MENSAGEM) }, (_, i) =>
        grupo.slice(i * POR_MENSAGEM, (i + 1) * POR_MENSAGEM),
      ),
    );
    for (const parte of partes) {
      const sourceRunId =
        lancadoPor(parte[0]!) ??
        (parte.every((resultado) => contam.has(resultado))
          ? execucaoEm(runs, parte[0]!.pedidasAqui[0]![0])
          : undefined);
      const chaves = parte.map(chaveDe);
      const tentativas = (yield* entregasDe(`|${chaves[0]!}|`, launcherThreadId)).length;
      if (tentativas >= TENTATIVAS) {
        for (const resultado of parte) {
          yield* semEntrega(resultado, "Não foi possível entregá-lo ao chat que o lançou.");
        }
        continue;
      }
      // A receipt is kept for its id for good, so a new attempt needs a new one.
      const marcas = parte.flatMap((resultado) =>
        marcasDosPedidos(resultado).map((marca) => `${marca}${ordemDe(resultado.runId)}`),
      );
      const id = `${JOCA_BOT_PREFIXO}${[...chaves, ...marcas, ...(tentativas === 0 ? [] : [`#${tentativas + 1}`])].join("|")}`;
      const textos = yield* Effect.forEach(parte, escrever);
      const primeiro = parte[0]!;
      const outcome = parte.every((item) => item.outcome === "completed")
        ? "completed"
        : parte.some((item) => item.outcome === "failed")
          ? "failed"
          : "cancelled";
      yield* threads
        .dispatch({
          type: "message.dispatch",
          commandId: CommandId.make(id),
          threadId: launcherThreadId,
          messageId: MessageId.make(`message:${id}`),
          text:
            textos.length === 1
              ? textos[0]!
              : `${textos.length} results from your bots.\n\n${textos.join("\n\n---\n\n")}`,
          notification: {
            source: { kind: "system", launchedThreadId: primeiro.threadId },
            ...(sourceRunId === undefined ? {} : { sourceRunId }),
            threads: parte.map(({ threadId, environmentId }) => ({
              threadId,
              ...(environmentId === null ? {} : { environmentId }),
            })),
            outcome,
            summary:
              parte.length === 1
                ? `${seguro(primeiro.title)} ${outcome}`
                : `${parte.length} bots: ${parte.map((item) => seguro(item.title)).join(", ")}`.slice(
                    0,
                    200,
                  ),
          },
          attachments: [],
          dispatchMode: { type: "queue_after_active" },
          createdBy: "agent",
          creationSource: "server",
        })
        .pipe(
          Effect.andThen(
            Effect.sync(() => {
              for (const chave of chaves) lembrar(chave);
              if (!parte.some((resultado) => contam.has(resultado))) return;
              entregasDaRotina.set(launcherThreadId, [
                ...(entregasDaRotina.get(launcherThreadId) ?? []),
                agoraMs,
              ]);
            }),
          ),
          Effect.catch((cause) =>
            Effect.logWarning("Could not hand over a bot's result; the next sweep retries", {
              launcherThreadId,
              cause,
            }),
          ),
        );
    }
    guardarRetidos(todos, retidos);
  });

  const entregarTodos = (resultados: ReadonlyArray<Resultado>) =>
    cadeado.withPermits(1)(
      Effect.forEach(
        Map.groupBy(resultados, (resultado) => resultado.launcherThreadId),
        ([launcherThreadId, dele]) =>
          entregar(launcherThreadId, dele).pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning("Could not hand over the results of a chat's bots; will retry", {
                launcherThreadId,
                cause,
              }),
            ),
          ),
        { discard: true },
      ),
    );

  /** What only the person can unblock: the bot is out of the sidebar, so nobody would see it. */
  const avisarSeParado = Effect.fn("JocaBotsMotor.avisarSeParado")(function* (
    shell: OrchestrationV2ThreadShell,
  ) {
    const fio = lidoDaShell(shell);
    if (fio.pedido !== null) {
      const chave = `espera:${fio.pedido.id}`;
      if (tratados.has(chave)) return;
      lembrar(chave);
      // The routines ask for theirs, after their own check.
      if (yield* temRotina(shell.id)) return;
      yield* avisarMudanca(chave, { tipo: "espera", fio, repetido: false, minutos: 0 });
      return;
    }
    if (shell.activeRunId === null && shell.handoffBlocked === true) {
      // A failed turn holds the queue for a person to look at, and nobody has a bot open.
      const { runs } = yield* threads.getThreadRecords(shell.id, ["runs"]);
      const presas = runs.filter((run) => run.status === "queued" && run.queueHeld === true);
      if (presas.length === 0 || shell.latestRunStopRequested === true) return;
      const chave = `fila:${presas[0]!.id}`;
      if (tratados.has(chave)) return;
      const avisada = yield* avisarPessoa(chave, {
        title: `Mensagens por ler: ${shell.title}`,
        body: `«${shell.title}» parou com ${presas.length === 1 ? "uma mensagem" : `${presas.length} mensagens`} por ler. Abre o chat do bot e retoma a fila, ou apaga-a.`,
        target: { environmentId: null, threadId: shell.id },
      });
      if (avisada) lembrar(chave);
      return;
    }
    if (
      shell.activeRunId === null ||
      shell.blockedOnThreadWait === true ||
      backgroundWorkHoldsCompletion(shell.pendingBackgroundTasks ?? [])
    ) {
      return;
    }
    const minutos = Math.floor(
      (DateTime.toEpochMillis(yield* DateTime.now) - fio.atualizadoEm) / 60_000,
    );
    const chave = `parado:${shell.activeRunId}`;
    if (minutos < JOCA_CHEFE_PARADO_MIN || tratados.has(chave)) return;
    lembrar(chave);
    yield* avisarMudanca(chave, { tipo: "parado", fio, repetido: false, minutos });
  });

  /** A bot whose chat is gone goes too, once it and the bots under it have nothing left to do. */
  const arquivarOrfao = Effect.fn("JocaBotsMotor.arquivarOrfao")(function* (
    threadId: ThreadId,
    launcherThreadId: ThreadId,
  ) {
    // Read again: a result of a bot under it may have reached it just now.
    const shell = yield* threads.getThreadShell(threadId);
    if (shell === null || shell.archivedAt !== null || botOcupado(shell)) return;
    // In the archive nobody would find what it left running, to stop it.
    if (oQueFicouLigado(shell).length > 0) return;
    const fora = yield* lancadorFora(launcherThreadId);
    if (fora === null || (yield* threads.botsBelow(shell.id)).some(botOcupado)) return;
    const commandId = CommandId.make(
      `${JOCA_BOT_PREFIXO}orfao:${shell.id}:${shell.latestRunId ?? ""}:${fora.em === null ? "sem-chat" : DateTime.formatIso(fora.em)}`,
    );
    // Once per archive: a bot the person brings back stays.
    if (yield* threads.hasAcceptedReceipt(commandId)) return;
    yield* threads.dispatch({ type: "thread.archive", commandId, threadId: shell.id });
  });

  const lerResultados = Effect.fnUntraced(function* (
    shell: OrchestrationV2ThreadShell & { readonly bot: OrchestrationV2BotOrigin },
  ) {
    const { bot } = shell;
    const { resultados, porAcabar, ligado } = yield* resultadosDoBot(
      shell,
      yield* temRotina(shell.id),
      resolvido,
      RESULTADO_VALIDADE_MS,
    ).pipe(
      Effect.provideService(ThreadManagementService, threads),
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.provideService(JocaBotsRemotos, remotos),
    );
    return {
      porAcabar: porAcabar.length > 0,
      resultados: resultados.map((resultado, i): Resultado => ({
        launcherThreadId: bot.launcher.threadId,
        ofAssistant: bot.assistantId !== null,
        environmentId: null,
        threadId: shell.id,
        title: shell.title,
        runId: resultado.runId,
        outcome: resultado.outcome,
        pedidaEm: DateTime.formatIso(resultado.pedidas[0]),
        pedidasAqui: resultado.pedidas.map((pedida) => {
          const em = DateTime.formatIso(pedida);
          return [em, em];
        }),
        paradoPelaPessoa: resultado.paradoPelaPessoa,
        promovido: bot.promotedAt !== null,
        ligado: i === resultados.length - 1 ? ligado : [],
        texto: textoFinal(shell.id, resultado.runId).pipe(
          Effect.provideService(ThreadManagementService, threads),
          Effect.catch((cause) =>
            Effect.logWarning("Could not read a bot's answer", { threadId: shell.id, cause }).pipe(
              Effect.as(""),
            ),
          ),
        ),
        lido: {
          ...lidoDaShell(shell),
          status: resultado.outcome,
          runId: resultado.runId,
          pedido: null,
          paragemPedida: resultado.paradoPelaPessoa,
        },
      })),
    };
  });

  const podeAcordar = (launcherThreadId: ThreadId) =>
    Effect.map(estadoDoFio(Option.some(sql), launcherThreadId), (estado) => estado === "livre");

  const tratarBots = Effect.fn("JocaBotsMotor.tratarBots")(function* (
    ids: ReadonlyArray<ThreadId>,
  ) {
    const parado = yield* tudoParado(Option.some(sql));
    const vistos: Array<{
      readonly shell: OrchestrationV2ThreadShell & { readonly bot: OrchestrationV2BotOrigin };
      readonly marca: string;
      readonly resultados: ReadonlyArray<Resultado>;
      readonly porAcabar: boolean;
    }> = [];
    const seguindo = <A, E>(threadId: ThreadId, effect: Effect.Effect<A, E>) =>
      effect.pipe(
        Effect.asVoid,
        Effect.catchCause((cause) =>
          Effect.logWarning("Could not follow a bot; the next sweep retries", { threadId, cause }),
        ),
      );
    for (const threadId of ids) {
      yield* seguindo(
        threadId,
        Effect.gen(function* () {
          const shell = yield* threads.getThreadShell(threadId);
          if (shell?.bot === undefined || shell.deletedAt !== null) return;
          const { bot } = shell;
          // After a restore another machine may be following the same bots.
          if (parado && !(yield* podeAcordar(bot.launcher.threadId))) return;
          if (eChatDoBot(shell) && shell.archivedAt === null) yield* avisarSeParado(shell);
          // A bot launched from another machine is followed by that machine.
          if (bot.launcher.environmentId !== null) return;
          const marca = `${shell.latestRunId ?? ""}:${shell.status}:${bot.promotedAt ?? ""}`;
          const lidos =
            emDia.get(threadId) === marca
              ? { resultados: [], porAcabar: false }
              : yield* lerResultados({ ...shell, bot });
          vistos.push({ shell: { ...shell, bot }, marca, ...lidos });
        }),
      );
    }
    yield* entregarTodos(vistos.flatMap(({ resultados }) => resultados));
    for (const { shell, marca, resultados, porAcabar } of vistos) {
      if (porAcabar || !resultados.every((resultado) => tratados.has(chaveDe(resultado)))) continue;
      if (!botOcupado(shell)) emDia.set(shell.id, marca);
      if (shell.archivedAt === null && shell.bot.promotedAt === null) {
        yield* seguindo(shell.id, arquivarOrfao(shell.id, shell.bot.launcher.threadId));
      }
    }
  });

  const mudarRemoto = (bot: BotRemoto, mudar: Partial<BotRemoto> | null) =>
    remotos.mudar((atual) =>
      atual.flatMap((outro) =>
        !mesmoBot(outro, bot) ? [outro] : mudar === null ? [] : [{ ...outro, ...mudar }],
      ),
    );

  const resultadosDoRemoto = (
    maquina: string,
    bot: BotRemoto,
    estado: EstadoNoPar,
    agora: DateTime.Utc,
    relogio: Relogio | null,
  ): ReadonlyArray<Resultado> => {
    const { projectId } = estado;
    if (projectId === undefined) return [];
    const lancado = bot.launchedAt ?? bot.changedAt;
    const porAquele = (em: string): Janela => {
      const ms = Date.parse(em);
      // Any time since its launch, when that machine does not say what time it has.
      const [de, ate] =
        relogio === null
          ? [Option.none(), Option.none()]
          : [DateTime.make(ms + relogio.deMs), DateTime.make(ms + relogio.ateMs)];
      // Nor when it gives one that cannot be: outside the calendar, or still to come.
      return Option.isNone(de) || Option.isNone(ate) || DateTime.isGreaterThan(de.value, agora)
        ? [lancado, DateTime.formatIso(agora)]
        : [DateTime.formatIso(de.value), DateTime.formatIso(ate.value)];
    };
    const title = estado.title === "" ? bot.title : estado.title;
    const lista =
      estado.results ??
      (estado.runId === undefined || estado.outcome === undefined
        ? []
        : [{ runId: estado.runId, outcome: estado.outcome }]);
    return lista.map(({ runId, outcome, ...resto }, i): Resultado => {
      const {
        requestedAt = lancado,
        requests = [],
        stoppedByUser = false,
      } = resto as {
        readonly requestedAt?: string;
        readonly requests?: ReadonlyArray<string>;
        readonly stoppedByUser?: boolean;
      };
      // The launch is the one request whose time is known here.
      const doLancamento = bot.lastRunId === undefined && i === 0;
      return {
        launcherThreadId: bot.launcherThreadId,
        ofAssistant: bot.ofAssistant,
        environmentId: bot.environmentId,
        threadId: bot.threadId,
        title,
        runId,
        outcome,
        pedidaEm: requestedAt,
        pedidasAqui: [
          ...(doLancamento ? [[lancado, lancado] as const] : []),
          ...(doLancamento && relogio === null
            ? []
            : (requests.length === 0 ? [requestedAt] : requests).map(porAquele)),
        ],
        paradoPelaPessoa: stoppedByUser,
        promovido: estado.promoted === true,
        ligado: runId === estado.runId ? (estado.leftRunning ?? []) : [],
        texto: Effect.succeed(runId === estado.runId ? (estado.text ?? null) : null),
        lido: {
          environmentId: bot.environmentId,
          maquina,
          threadId: bot.threadId,
          projectId,
          titulo: title,
          status: outcome,
          runId,
          pedido: null,
          classeDoErro: null,
          paragemPedida: stoppedByUser,
          atualizadoEm: 0,
        },
      };
    });
  };

  const avisarSemResultado = (bot: BotRemoto, chave: string, body: string) =>
    avisarPessoa(`${chave}:${bot.environmentId}:${bot.threadId}`, {
      title: `Sem resultado: ${bot.title}`,
      body,
      target: { environmentId: bot.environmentId, threadId: bot.threadId },
    });

  /** After its results were dealt with: put it away with its chat, bring it back, or forget it. */
  const tratarRemoto = Effect.fn("JocaBotsMotor.tratarRemoto")(function* (
    maquina: string,
    bot: BotRemoto,
    estado: EstadoNoPar,
    resultados: ReadonlyArray<Resultado>,
  ) {
    const agora = yield* DateTime.now;
    const answeredAt = DateTime.formatIso(agora);
    const fora = yield* lancadorFora(bot.launcherThreadId);
    if (bot.archivedWithChat === true) {
      if (fora !== null) return;
      yield* arrumarNoPar(cliente, aqui, bot, "unarchive");
      return yield* mudarRemoto(bot, {
        archivedWithChat: undefined,
        changedAt: answeredAt,
        answeredAt,
      });
    }
    const lancador = yield* threads.getThreadShell(bot.launcherThreadId);
    const apagado = lancador === null || lancador.deletedAt !== null;
    if (estado.state === "gone") {
      const avisado =
        apagado ||
        bot.working !== true ||
        (yield* avisarSemResultado(
          bot,
          "perdido",
          `«${bot.title}» (${maquina}) foi arquivado ou apagado lá antes de o resultado chegar aqui.`,
        ));
      return avisado ? yield* mudarRemoto(bot, null) : undefined;
    }
    const aTrabalhar = estado.state !== "ended" || estado.working === true;
    const ficouLigado = (estado.leftRunning?.length ?? 0) > 0;
    // Only its launch told a machine from before bots which turn to follow, and this one did not.
    const semTurno = estado.state === "ended" && estado.runId === undefined;
    // Each sweep asks again, until its machine says it stopped.
    if (apagado && (aTrabalhar || ficouLigado || semTurno)) yield* pararNoPar(cliente, aqui, bot);
    const entregues = resultados.every((resultado) => tratados.has(chaveDe(resultado)));
    const working = aTrabalhar || !entregues;
    const lastRunId = resultados.at(-1)?.runId;
    const novo = entregues && lastRunId !== undefined && lastRunId !== bot.lastRunId;
    const changedAt = novo ? answeredAt : bot.changedAt;
    if (!working) {
      if (estado.promoted === true) {
        const avisado =
          !semTurno ||
          apagado ||
          (yield* avisarSemResultado(
            bot,
            "sem-turno",
            `«${bot.title}» está em ${maquina}, que tem uma versão anterior e não diz quando ele acaba. O resultado fica no chat dele, nessa máquina.`,
          ));
        return avisado ? yield* mudarRemoto(bot, null) : undefined;
      }
      if (fora !== null && !ficouLigado) {
        yield* arrumarNoPar(cliente, aqui, bot, "archive");
        return yield* mudarRemoto(
          bot,
          apagado ? null : { archivedWithChat: true, working: false, changedAt, answeredAt },
        );
      }
      if (DateTime.toEpochMillis(agora) - Date.parse(changedAt) >= REMOTO_VALIDADE_MS) {
        return yield* mudarRemoto(bot, null);
      }
    }
    const velha =
      bot.answeredAt === undefined ||
      DateTime.toEpochMillis(agora) - Date.parse(bot.answeredAt) >= HORA_MS;
    if (novo || working !== bot.working || velha || bot.gaveUp === true) {
      yield* mudarRemoto(bot, {
        working,
        gaveUp: undefined,
        changedAt,
        answeredAt,
        ...(novo ? { lastRunId } : {}),
      });
    }
  });

  /** Launches nobody can say anything about any more: the person is the one who can look. */
  const avisarLancamentos = Effect.fnUntraced(function* (
    pedidos: ReadonlyArray<PorConfirmar>,
    maquina: string,
    porque: string,
  ) {
    for (const pedido of pedidos) {
      const { environmentId, em, launcherThreadId, title = "Bot" } = pedido;
      const avisado = yield* avisarPessoa(
        `lancamento:${environmentId}:${launcherThreadId ?? ""}:${em}`,
        {
          title: `Por confirmar: ${title}`,
          body: `O pedido para lançar «${title}» em ${maquina} ficou sem resposta. ${porque} Pode estar lá a trabalhar: vê os chats dessa máquina.`,
          target:
            launcherThreadId === undefined
              ? undefined
              : { environmentId: null, threadId: launcherThreadId },
        },
      );
      if (avisado) yield* remotos.respondido(pedido);
    }
  });

  /** A launch whose reply was lost: the bot may be running there with nobody following it. */
  const procurarPerdidos = Effect.fn("JocaBotsMotor.procurarPerdidos")(function* (
    environmentId: EnvironmentId,
    maquina: string,
  ) {
    const agoraMs = DateTime.toEpochMillis(yield* DateTime.now);
    const pedidos = (yield* remotos.porConfirmar).filter(
      (pedido) =>
        pedido.environmentId === environmentId &&
        agoraMs - Date.parse(pedido.em) >= LANCAMENTO_ESPERA_MS,
    );
    // The newest first: confirming it confirms the ones before it.
    if (pedidos.length === 0) return;
    const { launched } = yield* pedirAoPar(cliente, aqui, { environmentId }, "joca_bot_peer", {
      arguments: { threadIds: [] },
      success: EstadosNoPar,
    }).pipe(Effect.catchIf(semEssaFerramenta, () => Effect.succeed({ launched: undefined })));
    if (launched === undefined) {
      return yield* avisarLancamentos(
        pedidos,
        maquina,
        "Essa máquina tem uma versão anterior, que não sabe dizer que bots tem.",
      );
    }
    const seguidos = yield* remotos.listar;
    for (const { threadId, launcherThreadId, title, ofAssistant } of launched) {
      if (seguidos.some((bot) => mesmoBot(bot, { environmentId, threadId }))) continue;
      if ((yield* threads.getThreadShell(launcherThreadId)) === null) continue;
      // Found long after: what it was asked for is told by when it was launched.
      const pedido = pedidos.find(
        (item) => item.launcherThreadId === launcherThreadId && item.title === title,
      );
      yield* remotos.registar({
        environmentId,
        threadId,
        launcherThreadId,
        title,
        ofAssistant,
        ...(pedido === undefined ? {} : { launchedAt: pedido.em }),
      });
    }
    yield* remotos.confirmados(pedidos[0]!);
  });

  /** Bots whose machine is not linked any more, or has not answered for days. */
  const tratarAusentes = Effect.fn("JocaBotsMotor.tratarAusentes")(function* () {
    const agoraMs = DateTime.toEpochMillis(yield* DateTime.now);
    const calado = (desde: string) => agoraMs - Date.parse(desde) >= REMOTO_VALIDADE_MS;
    for (const bot of yield* remotos.listar) {
      // Asked for each one now: a machine linked during this sweep counts too.
      const ligada = Option.getOrUndefined(yield* links.get(bot.environmentId));
      const maquina = ligada?.label ?? bot.machine ?? "outra máquina";
      const apagado = (yield* threads.getThreadShell(bot.launcherThreadId))?.deletedAt !== null;
      if (ligada === undefined) {
        const avisado =
          !porAcabarFora(bot) ||
          (yield* avisarSemResultado(
            bot,
            `retirada:${bot.launchedAt ?? bot.changedAt}`,
            `«${bot.title}» estava por acabar em ${maquina}, que já não está ligada a esta. O que fizer fica no chat dele, nessa máquina.`,
          ));
        if (avisado) yield* mudarRemoto(bot, null);
        continue;
      }
      if (bot.machine !== maquina) yield* mudarRemoto(bot, { machine: maquina });
      const desde = bot.answeredAt ?? bot.launchedAt ?? bot.changedAt;
      if (!porAcabarFora(bot) || !calado(desde)) continue;
      const avisado = yield* avisarSemResultado(
        bot,
        `calada:${desde}`,
        apagado
          ? `«${bot.title}» está em ${maquina}, que não responde há três dias. Para quando ela voltar.`
          : `«${bot.title}» está em ${maquina}, que não responde há três dias. Se ela voltar, o resultado ainda chega.`,
      );
      if (avisado) yield* mudarRemoto(bot, { gaveUp: true });
    }
    for (const pedido of yield* remotos.porConfirmar) {
      const ligada = Option.getOrUndefined(yield* links.get(pedido.environmentId));
      if (ligada !== undefined && !calado(pedido.em)) continue;
      yield* avisarLancamentos(
        [pedido],
        ligada?.label ?? "outra máquina",
        ligada === undefined ? "Essa máquina já não está ligada a esta." : "Ela não responde.",
      );
    }
  });

  /** Deleted here by the person. One a restored copy does not know is not. */
  const foiApagado = (threadId: ThreadId) =>
    threads.getThreadRecords(threadId, []).pipe(
      Effect.map(({ thread }) => thread.deletedAt !== null),
      Effect.orElseSucceed(() => false),
    );

  const varrerMaquina = Effect.fnUntraced(function* (
    link: { readonly environmentId: EnvironmentId; readonly label: string },
    daReposicao: boolean,
  ) {
    const { environmentId, label } = link;
    if (!daReposicao) {
      yield* procurarPerdidos(environmentId, label).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Could not look for bots whose launch lost its reply", {
            environmentId,
            cause,
          }),
        ),
      );
    }
    const parado = yield* tudoParado(Option.some(sql));
    const dela: Array<BotRemoto> = [];
    for (const bot of yield* remotos.listar) {
      if (bot.environmentId !== environmentId) continue;
      // Stopping work never waits for the resume.
      const segue =
        !parado ||
        (yield* podeAcordar(bot.launcherThreadId)) ||
        (yield* foiApagado(bot.launcherThreadId));
      if (segue) dela.push(bot);
    }
    for (let i = 0; i < dela.length; i += PEER_LOTE) {
      const lote = dela.slice(i, i + PEER_LOTE);
      const antes = DateTime.toEpochMillis(yield* DateTime.now);
      const { bots, now } = yield* lerNoPar(cliente, aqui, lote);
      const agora = yield* DateTime.now;
      const la = now === undefined ? Number.NaN : Date.parse(now);
      const relogio = Number.isNaN(la)
        ? null
        : { deMs: antes - la, ateMs: DateTime.toEpochMillis(agora) - la };
      const lidos = lote.flatMap((bot) => {
        const estado = bots.find((item) => item.threadId === bot.threadId);
        return estado === undefined
          ? []
          : [{ bot, estado, resultados: resultadosDoRemoto(label, bot, estado, agora, relogio) }];
      });
      yield* entregarTodos(lidos.flatMap(({ resultados }) => resultados));
      for (const { bot, estado, resultados } of lidos) {
        yield* tratarRemoto(label, bot, estado, resultados).pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("Could not follow a bot on a linked machine; will retry", {
              environmentId,
              threadId: bot.threadId,
              cause,
            }),
          ),
        );
      }
    }
  });

  const varrerRemotos = Effect.fn("JocaBotsMotor.varrerRemotos")(
    function* () {
      const daReposicao = yield* emEsperaDaReposicao(Option.some(sql));
      if ((yield* remotos.listar).length + (yield* remotos.porConfirmar).length === 0) return;
      const ligadas = yield* links.list;
      yield* Effect.forEach(
        ligadas.filter((link) => link.status === "reachable"),
        (link) =>
          varrerMaquina(link, daReposicao).pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning("Could not follow the bots on a linked machine; will retry", {
                environmentId: link.environmentId,
                cause,
              }),
            ),
          ),
        { concurrency: 4, discard: true },
      );
      // After the ones back online were asked: their results still count.
      if (!daReposicao) yield* tratarAusentes();
    },
    (effect) => cadeadoDosRemotos.withPermits(1)(effect),
  );

  const varrer = () =>
    DateTime.now.pipe(
      Effect.flatMap((agora) =>
        botsPorEntregar(
          sql,
          DateTime.formatIso(DateTime.subtract(agora, { milliseconds: RESULTADO_VALIDADE_MS })),
        ),
      ),
      Effect.flatMap(tratarBots),
      Effect.andThen(varrerRemotos()),
      Effect.catchCause((cause) => Effect.logWarning("The sweep of the bots failed", { cause })),
    );

  const juntar = Effect.fnUntraced(function* (threadId: ThreadId) {
    const jaMarcado = porJuntar.size > 0;
    porJuntar.add(threadId);
    if (jaMarcado) return;
    yield* Effect.sleep(JUNTAR).pipe(
      Effect.andThen(
        Effect.suspend(() => {
          const ids = [...porJuntar];
          porJuntar.clear();
          return tratarBots(ids);
        }),
      ),
      Effect.forkDetach,
    );
  });

  const aoEvento = (event: OrchestrationV2DomainEvent) => {
    switch (event.type) {
      case "run.updated":
        return eDesfecho(event.payload.status) ? juntar(event.threadId) : Effect.void;
      case "runtime-request.updated":
        return tratarBots([event.threadId]);
      case "thread.deleted":
        // Its bots elsewhere stop now, not at the next sweep.
        return varrerRemotos().pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("Could not stop the bots of a deleted chat elsewhere", { cause }),
          ),
          Effect.forkDetach,
          Effect.asVoid,
        );
      default:
        return Effect.void;
    }
  };

  const start = Effect.fn("JocaBotsMotor.start")(function* () {
    // What bots finished meanwhile is owed: it goes now, not at the next sweep.
    yield* definirAoRetomar(varrer());
    yield* forkParked(Stream.runForEach(orchestrator.streamDomainEvents, aoEvento));
    yield* forkParked(varrer().pipe(Effect.repeat(Schedule.spaced(JOCA_CHEFE_VARREDURA))));
  });

  return { start, varrer, aoEvento };
});

export const layer = Layer.effectDiscard(make.pipe(Effect.flatMap((motor) => motor.start())));
