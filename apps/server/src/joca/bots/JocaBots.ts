import {
  CommandId,
  eChatDoBot,
  type EnvironmentId,
  JocaBotError,
  type JocaBotPromoteResult,
  type OrchestrationV2BotOrigin,
  type OrchestrationV2ThreadShell,
  OrchestratorMcpFailure,
  type RunId,
  type ThreadId,
} from "@t3tools/contracts";
import {
  botOcupado,
  idDaCopiaDoBot,
  JOCA_BOTS_MAXIMO,
  JOCA_BOTS_NIVEIS,
} from "@t3tools/shared/jocaBots";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Semaphore from "effect/Semaphore";

import * as McpInvocationContext from "../../mcp/McpInvocationContext.ts";
import { ThreadManagementService } from "../../orchestration-v2/ThreadManagementService.ts";
import { assistenteIlegivel } from "../assistentes/quemAbre.ts";
import { JocaBotsRemotos, porAcabarFora } from "./remotos.ts";

export const JOCA_BOT_PREFIXO = "joca-bot:";

type Quem = Pick<
  McpInvocationContext.McpInvocationScope,
  "thread" | "client" | "assistant" | "environmentId" | "jocaRotina"
>;

const recusa = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });

/**
 * The mark of a copy the calling chat makes while nobody drives it: a bot still to be promoted, a
 * subagent, a workflow step or a routine. Undefined for a chat the person drives, whose copies are
 * theirs.
 */
export const marcaDeQuemChama = Effect.fn("JocaBots.marcaDeQuemChama")(function* (
  scope: Quem,
): Effect.fn.Return<
  OrchestrationV2BotOrigin | undefined,
  OrchestratorMcpFailure,
  ThreadManagementService
> {
  // A call over a link was already checked on the machine its chat is in.
  if (scope.thread === undefined) return undefined;
  const { threadId } = scope.thread;
  const shell = yield* (yield* ThreadManagementService)
    .getThreadShell(threadId)
    .pipe(Effect.orElseSucceed(() => null));
  if (shell === null) {
    return yield* new OrchestratorMcpFailure({
      code: "orchestration_error",
      message: "Could not read this chat. No thread was created. Retry in a moment.",
    });
  }
  const launchedAt = DateTime.formatIso(yield* DateTime.now);
  if (shell.bot != null) {
    return shell.bot.promotedAt === null ? { ...shell.bot, launchedAt } : undefined;
  }
  const ninguem =
    scope.thread.subagent === true ||
    scope.jocaRotina === true ||
    scope.assistant?.role === "routine" ||
    shell.lineage.relationshipToParent === "subagent" ||
    shell.delegatedFrom != null ||
    shell.workflowRun != null;
  if (!ninguem) return undefined;
  const casa = scope.assistant?.environmentId ?? null;
  return {
    launcher: { environmentId: null, threadId },
    assistantId: scope.assistant?.id ?? null,
    assistantEnvironmentId: casa === scope.environmentId ? null : casa,
    launchedAt,
    promotedAt: null,
    promotedBy: null,
  };
});

/** An ordinary chat reaches what is closed to a bot, so only a chat someone drives opens one. */
export const soQuemEConduzidoAbreChats = Effect.fn("JocaBots.soQuemEConduzidoAbreChats")(function* (
  scope: Quem,
) {
  if ((yield* marcaDeQuemChama(scope)) === undefined) return;
  return yield* new OrchestratorMcpFailure({
    code: "capability_denied",
    message:
      "Nobody drives this chat, so it cannot open ordinary chats. No thread was created. Launch a bot instead, or ask the person to turn this bot into a chat.",
  });
});

/** A launch this old that made no bot never will, or its bot is counted by itself. */
const RESERVA_MS = 5 * 60_000;
/** Bots let through and not yet at work, by the chat at the top. */
const reservas = new Map<ThreadId, { readonly topo: ThreadId; readonly em: number }>();
/** Its launch failed, so its place is free again. */
export const largarReserva = (novo: ThreadId) => Effect.sync(() => reservas.delete(novo));
// By the chat at the top: two launches at once must not both take its last place.
const cadeados = new Map<ThreadId, Semaphore.Semaphore>();
const cadeadoDe = (topo: ThreadId) => {
  const cadeado = cadeados.get(topo) ?? Semaphore.makeUnsafe(1);
  cadeados.set(topo, cadeado);
  return cadeado;
};

const contarBots = Effect.fnUntraced(function* (topo: ThreadId, novo: ThreadId | undefined) {
  const remotos = yield* Effect.serviceOption(JocaBotsRemotos);
  const threads = yield* ThreadManagementService;
  const agora = DateTime.toEpochMillis(yield* DateTime.now);
  const abaixo = yield* threads.botsBelow(topo);
  const lancadores = new Set([topo, ...abaixo.map((bot) => bot.id)]);
  const daqui = new Set(abaixo.filter(botOcupado).map((bot) => bot.id));
  const arrancados = new Set(abaixo.filter((bot) => bot.latestRunId !== null).map((bot) => bot.id));
  for (const [id, reserva] of reservas) {
    if (arrancados.has(id) || agora - reserva.em >= RESERVA_MS) reservas.delete(id);
    else if (reserva.topo === topo && id !== novo) daqui.add(id);
  }
  if (Option.isNone(remotos)) return daqui.size;
  const fora = (yield* remotos.value.listar).filter(
    (bot) => porAcabarFora(bot) && lancadores.has(bot.launcherThreadId),
  );
  const aCaminho = (yield* remotos.value.porConfirmar).filter(
    (pedido) =>
      pedido.launcherThreadId !== undefined &&
      lancadores.has(pedido.launcherThreadId) &&
      agora - Date.parse(pedido.em) < RESERVA_MS,
  );
  return daqui.size + fora.length + aCaminho.length;
});

/**
 * How many levels below an ordinary chat a bot of `lancador` would be, once `reservar` took its
 * place. Refused past the limits: each result wakes its launcher, which can launch more.
 */
const ocuparLugar = Effect.fn("JocaBots.ocuparLugar")(
  function* (
    lancador: ThreadId,
    novo: ThreadId | undefined,
    reservar: (topo: ThreadId, em: DateTime.Utc) => Effect.Effect<void>,
  ) {
    const threads = yield* ThreadManagementService;
    const remotos = yield* Effect.serviceOption(JocaBotsRemotos);
    let topo = lancador;
    let nivel = 1;
    const vistos = new Set<ThreadId>();
    while (!vistos.has(topo)) {
      vistos.add(topo);
      const shell = yield* threads.getThreadShell(topo);
      if (shell === null || !eChatDoBot(shell) || shell.bot === undefined) break;
      if (shell.bot.launcher.environmentId !== null) {
        nivel += Option.isNone(remotos) ? 1 : yield* remotos.value.nivelDe(topo);
        break;
      }
      nivel += 1;
      topo = shell.bot.launcher.threadId;
    }
    if (nivel > JOCA_BOTS_NIVEIS) {
      return yield* recusa(
        `This bot is already ${JOCA_BOTS_NIVEIS} levels deep, the most there can be, so it cannot launch bots of its own. No thread was created. Do the work here, and say in your answer what is left.`,
      );
    }
    yield* cadeadoDe(topo).withPermits(1)(
      Effect.gen(function* () {
        const aTrabalhar = yield* contarBots(topo, novo);
        if (aTrabalhar >= JOCA_BOTS_MAXIMO) {
          return yield* recusa(
            `This chat and its bots already have ${aTrabalhar} bots at work, and the most is ${JOCA_BOTS_MAXIMO}. No thread was created. End your turn: each result comes back here by itself, and then you can launch more.`,
          );
        }
        yield* reservar(topo, yield* DateTime.now);
      }),
    );
    return nivel;
  },
  (effect) =>
    effect.pipe(
      Effect.catchIf(
        (error) => error._tag !== "OrchestratorMcpFailure",
        (cause) =>
          Effect.logWarning("Could not count a chat's bots", { cause }).pipe(
            Effect.andThen(
              Effect.fail(
                new OrchestratorMcpFailure({
                  code: "orchestration_error",
                  message:
                    "Could not count the bots of this chat. No thread was created. Retry in a moment.",
                }),
              ),
            ),
          ),
      ),
    ),
);

/**
 * What a launch in a linked environment sends: `bot` is the default there, and older ones refuse
 * `as`. Returns how deep the bot will be; undefined when it is not one.
 */
export const prepararLancamentoRemoto = Effect.fn("JocaBots.prepararLancamentoRemoto")(function* (
  scope: Quem,
  args: Record<string, unknown>,
  environmentId: EnvironmentId,
) {
  if (args.as === "chat") {
    yield* soQuemEConduzidoAbreChats(scope);
    return undefined;
  }
  delete args.as;
  if (scope.assistant?.id === null) return yield* assistenteIlegivel;
  const lancador = McpInvocationContext.callerThread(scope);
  if (lancador === undefined) return undefined;
  // Only a workflow names a run, and it has no thread.
  delete args.workflowRun;
  if (args.delegatedFrom !== undefined) return undefined;
  const remotos = yield* Effect.serviceOption(JocaBotsRemotos);
  return yield* ocuparLugar(lancador.threadId, undefined, (_topo, em) =>
    Option.isNone(remotos)
      ? Effect.void
      : remotos.value.vaiLancar({
          ...pedidoDe(lancador.threadId, args, environmentId),
          em: DateTime.formatIso(em),
        }),
  );
});

const pedidoDe = (
  launcherThreadId: ThreadId,
  { title }: Record<string, unknown>,
  environmentId: EnvironmentId,
) => ({ environmentId, launcherThreadId, ...(typeof title === "string" ? { title } : {}) });

/** A launch that never ran there has no bot to look for. One that may have run stays noted. */
export const lancamentoFalhou = Effect.fn("JocaBots.lancamentoFalhou")(function* (
  scope: Quem,
  args: Record<string, unknown>,
  environmentId: EnvironmentId,
  error: OrchestratorMcpFailure,
) {
  const lancador = McpInvocationContext.callerThread(scope);
  const remotos = yield* Effect.serviceOption(JocaBotsRemotos);
  if (lancador === undefined || Option.isNone(remotos)) return;
  if (error.code === "orchestration_error" && !/did not run there/.test(error.message)) return;
  yield* remotos.value.respondido(pedidoDe(lancador.threadId, args, environmentId));
});

/** Who the new chat is a bot of; undefined when it is an ordinary chat. */
export const origemPara = Effect.fn("JocaBots.origemPara")(function* (
  scope: Quem,
  input: {
    readonly as?: "bot" | "chat" | undefined;
    /** A delegated task or a workflow step belongs to its run, not to a chat's bots. */
    readonly deOutraTarefa?: boolean;
    /** The run that is launching it, when the launcher is a chat of this machine. */
    readonly corrida?: RunId | null | undefined;
    /** The bot this call makes, unless it only repeats an earlier launch. */
    readonly novo?: ThreadId | undefined;
  },
): Effect.fn.Return<
  OrchestrationV2BotOrigin | undefined,
  OrchestratorMcpFailure,
  ThreadManagementService
> {
  const lancador = McpInvocationContext.callerThread(scope);
  if (lancador === undefined) {
    if (input.as !== "bot") return undefined;
    return yield* recusa("Only a chat can launch a bot. Omit `as`.");
  }
  if (input.as === "chat") {
    yield* soQuemEConduzidoAbreChats(scope);
    return undefined;
  }
  // Only a link's word for it counts, as in the launch itself.
  if (input.deOutraTarefa === true && scope.thread === undefined) return undefined;
  const assistente = scope.assistant ?? scope.client?.senderAssistant;
  if (assistente?.id === null) return yield* assistenteIlegivel;
  if (input.novo !== undefined) {
    const { novo } = input;
    if (lancador.environmentId === undefined) {
      yield* ocuparLugar(lancador.threadId, novo, (topo, em) =>
        Effect.sync(() => {
          reservas.set(novo, { topo, em: DateTime.toEpochMillis(em) });
        }),
      );
    } else {
      // The machine that launches counts; this one only has to remember how deep it already is.
      const nivel = scope.client?.senderBotLevel ?? 1;
      const remotos = yield* Effect.serviceOption(JocaBotsRemotos);
      if (nivel > 1 && Option.isSome(remotos)) {
        yield* remotos.value.guardarNivel(input.novo, nivel);
      }
    }
  }
  const casaDoAssistente = assistente?.environmentId ?? null;
  return {
    launcher: { environmentId: lancador.environmentId ?? null, threadId: lancador.threadId },
    assistantId: assistente?.id ?? null,
    assistantEnvironmentId: casaDoAssistente === scope.environmentId ? null : casaDoAssistente,
    launchedAt: DateTime.formatIso(yield* DateTime.now),
    ...(input.corrida == null ? {} : { launcherRunId: input.corrida }),
    promotedAt: null,
    promotedBy: null,
  };
});

const erro = (reason: JocaBotError["reason"], detail: string) =>
  new JocaBotError({ reason, detail });

const falhou = (cause: unknown) =>
  Effect.logWarning("Could not promote a bot", { cause }).pipe(
    Effect.andThen(Effect.fail(erro("io", "Could not turn this bot into a chat. Try again."))),
  );

/** Makes a bot an ordinary chat, or opens a copy of a stopped subagent as one. */
export const promover = Effect.fn("JocaBots.promover")(function* (input: {
  readonly threadId: ThreadId;
  readonly requestId: string;
  readonly by: "user" | "agent";
}): Effect.fn.Return<JocaBotPromoteResult, JocaBotError, ThreadManagementService> {
  const threads = yield* ThreadManagementService;
  const ler = (threadId: ThreadId) =>
    threads.getThreadShell(threadId).pipe(Effect.catch(falhou)) as Effect.Effect<
      OrchestrationV2ThreadShell | null,
      JocaBotError
    >;
  const shell = yield* ler(input.threadId);
  if (shell === null || shell.deletedAt !== null) {
    return yield* erro("not-found", "This bot no longer exists.");
  }
  if (shell.bot !== undefined) {
    if (shell.bot.promotedAt === null) {
      // A second promotion that raced this one changes nothing, which the orchestrator refuses.
      const promoveu = yield* threads
        .dispatch({
          type: "thread.bot.promote",
          commandId: CommandId.make(
            `${JOCA_BOT_PREFIXO}promover:${input.threadId}:${input.requestId}`,
          ),
          threadId: input.threadId,
          promotedBy: input.by,
        })
        .pipe(Effect.exit);
      if (promoveu._tag === "Failure") {
        const depois = yield* ler(input.threadId);
        if (depois?.bot?.promotedAt == null) return yield* falhou(promoveu.cause);
      }
    }
    // Its launcher's archive may have taken it: the person asked for a chat they can see.
    if (shell.archivedAt !== null) {
      yield* threads
        .dispatch({
          type: "thread.unarchive",
          commandId: CommandId.make(
            `${JOCA_BOT_PREFIXO}desarquivar:${input.threadId}:${DateTime.formatIso(shell.archivedAt)}`,
          ),
          threadId: input.threadId,
        })
        .pipe(Effect.catch(falhou));
    }
    return { threadId: input.threadId, copied: false };
  }
  if (shell.lineage.relationshipToParent !== "subagent") {
    return yield* erro("not-a-bot", "This is already a chat, not a bot.");
  }
  const copia = idDaCopiaDoBot(input.threadId);
  const copiaFeita = Effect.gen(function* () {
    const feita = yield* ler(copia);
    if (feita === null) return null;
    if (feita.deletedAt !== null) {
      return yield* erro("unsupported", "The chat made from this bot was deleted.");
    }
    return { threadId: copia, copied: true } satisfies JocaBotPromoteResult;
  });
  const existente = yield* copiaFeita;
  if (existente !== null) return existente;
  if (shell.activeRunId !== null) {
    return yield* erro("busy", "This bot is still working. Wait for it to finish, then try again.");
  }
  if (shell.latestRunId === null) {
    return yield* erro("unsupported", "This bot has no conversation to open as a chat.");
  }
  const criou = yield* threads
    .dispatch({
      type: "thread.fork",
      commandId: CommandId.make(`${JOCA_BOT_PREFIXO}copia:${input.threadId}:${input.requestId}`),
      sourceThreadId: input.threadId,
      targetThreadId: copia,
      sourcePoint: { type: "run", runId: shell.latestRunId },
      title: shell.title.trim() === "" ? "Bot" : shell.title,
      createdBy: input.by === "user" ? "user" : "agent",
      creationSource: "server",
    })
    .pipe(Effect.exit);
  if (criou._tag === "Failure") {
    const deOutro = yield* copiaFeita;
    if (deOutro !== null) return deOutro;
    return yield* falhou(criou.cause);
  }
  return { threadId: copia, copied: true };
});
