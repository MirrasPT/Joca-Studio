import {
  type EnvironmentId,
  JocaBotError,
  type JocaBotsElsewhere,
  OrchestrationV2DispatchCommandResult,
  OrchestratorMcpThreadInterruptResult,
  OrchestratorMcpThreadReadResult,
  OrchestratorMcpThreadWaitResult,
  ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";

import type { PeerMcpClient } from "../../peer/PeerMcpClient.ts";
import { BotParado, type EstadoNoPar, EstadosNoPar } from "./mcp.ts";
import type { BotRemoto } from "./remotos.ts";
import { eDesfecho } from "./resultado.ts";

type Cliente = PeerMcpClient["Service"];

const TEMPO = "30 seconds";
const LIMITES = { runtimeMode: "full-access", interactionMode: "default" } as const;

export const pedirAoPar = <S extends Schema.Decoder<unknown>>(
  cliente: Cliente,
  aqui: EnvironmentId,
  bot: Pick<BotRemoto, "environmentId"> & Partial<Pick<BotRemoto, "launcherThreadId">>,
  tool: string,
  pedido: { readonly arguments: Record<string, unknown>; readonly success: S },
) =>
  cliente
    .call({
      environmentId: bot.environmentId,
      tool,
      ...pedido,
      limits: LIMITES,
      sender: {
        environmentId: aqui,
        // A call for no chat in particular still has to say which machine asks.
        threadId: bot.launcherThreadId ?? ThreadId.make("joca-bots"),
        title: "",
      },
    })
    .pipe(Effect.timeout(TEMPO));

type ErroDoPar = Effect.Error<ReturnType<typeof pedirAoPar>>;

/** A machine from before bots answers without the `joca_bot_` tools. */
export const semEssaFerramenta = (error: { readonly _tag: string; readonly message?: string }) =>
  error._tag === "OrchestratorMcpFailure" &&
  /joca_bot_(peer|stop)/.test(error.message ?? "") &&
  /not found|unknown tool/i.test(error.message ?? "");

/**
 * What a machine from before bots can still say. Its chat is an ordinary one there, which the
 * person goes on talking to: only the launch's own work comes back, and then it is let go.
 */
const lerComoChat = Effect.fnUntraced(function* (
  cliente: Cliente,
  aqui: EnvironmentId,
  bot: BotRemoto,
): Effect.fn.Return<EstadoNoPar, ErroDoPar> {
  const { threadId, launchRunId } = bot;
  const { thread } = yield* pedirAoPar(cliente, aqui, bot, "t3_thread_read", {
    arguments: { threadId, limit: 1, runLimit: 1 },
    success: OrchestratorMcpThreadReadResult,
  });
  const { projectId, title } = thread;
  if (launchRunId === undefined) return { threadId, title, state: "ended", promoted: true };
  const { timedOut, status, resultRun } = yield* pedirAoPar(cliente, aqui, bot, "t3_thread_wait", {
    arguments: { threadId, runId: launchRunId, timeoutMs: 1, untilDelegatedWorkSettled: true },
    success: OrchestratorMcpThreadWaitResult,
  });
  const outcome = resultRun?.status ?? status;
  return timedOut || !eDesfecho(outcome)
    ? { threadId, title, state: "going" }
    : {
        threadId,
        projectId,
        title,
        state: "ended",
        runId: resultRun?.runId ?? launchRunId,
        outcome,
        promoted: true,
      };
});

/** Those it could not read are left out: they are asked for again. */
export const lerNoPar = (cliente: Cliente, aqui: EnvironmentId, lote: ReadonlyArray<BotRemoto>) =>
  pedirAoPar(cliente, aqui, lote[0]!, "joca_bot_peer", {
    arguments: { threadIds: lote.map((bot) => bot.threadId) },
    success: EstadosNoPar,
  }).pipe(
    Effect.catchIf(semEssaFerramenta, () =>
      Effect.forEach(
        lote,
        (bot) =>
          lerComoChat(cliente, aqui, bot).pipe(
            Effect.map((estado): ReadonlyArray<EstadoNoPar> => [estado]),
            Effect.catchIf(
              (error) =>
                error._tag === "OrchestratorMcpFailure" && error.code === "thread_not_found",
              () => Effect.succeed([{ threadId: bot.threadId, title: "", state: "gone" as const }]),
            ),
            Effect.catch((cause) =>
              Effect.logWarning("Could not read a bot on an older linked machine", {
                environmentId: bot.environmentId,
                threadId: bot.threadId,
                cause,
              }).pipe(Effect.as([])),
            ),
          ),
        { concurrency: 4 },
      ).pipe(Effect.map((bots) => ({ bots: bots.flat(), now: undefined }))),
    ),
  );

/** The bot and those under it, as its Stop button there does. */
export const pararNoPar = (cliente: Cliente, aqui: EnvironmentId, bot: BotRemoto) =>
  pedirAoPar(cliente, aqui, bot, "joca_bot_stop", {
    arguments: { threadId: bot.threadId },
    success: BotParado,
  }).pipe(
    Effect.asVoid,
    // From before bots, so none is under it there.
    Effect.catchIf(semEssaFerramenta, () =>
      pedirAoPar(cliente, aqui, bot, "t3_thread_interrupt", {
        arguments: { threadId: bot.threadId, stop: true },
        success: OrchestratorMcpThreadInterruptResult,
      }).pipe(Effect.asVoid),
    ),
  );

export const arrumarNoPar = (
  cliente: Cliente,
  aqui: EnvironmentId,
  bot: BotRemoto,
  action: "archive" | "unarchive",
) =>
  pedirAoPar(cliente, aqui, bot, "t3_thread_organize", {
    arguments: { threadId: bot.threadId, action },
    success: OrchestrationV2DispatchCommandResult,
  }).pipe(
    Effect.asVoid,
    Effect.catchIf(
      (error) =>
        error._tag === "OrchestratorMcpFailure" &&
        error.message.includes(action === "archive" ? "already archived" : "not archived"),
      () => Effect.void,
    ),
  );

type Arquivar = (bot: BotRemoto) => Effect.Effect<void, { readonly message: string }>;
// The links to other machines are made after the services that dismiss a bot, so the engine,
// which has them, lends its own way.
let arquivarPeloMotor: Arquivar = () =>
  Effect.fail({ message: "Linked environments are not up yet." });
export const arquivarNoPar: Arquivar = (bot) => arquivarPeloMotor(bot);
export const definirArquivar = (novo: Arquivar) => {
  arquivarPeloMotor = novo;
};

type NoutrasMaquinas = (
  threadIds: ReadonlyArray<ThreadId>,
) => Effect.Effect<JocaBotsElsewhere, JocaBotError>;
let noutrasPeloMotor: NoutrasMaquinas = () =>
  Effect.fail(new JocaBotError({ reason: "unavailable", detail: "The bots are not up yet." }));
/** The bots under these chats that run on linked machines, for the question before deleting. */
export const botsNoutrasMaquinas: NoutrasMaquinas = (threadIds) => noutrasPeloMotor(threadIds);
export const definirNoutrasMaquinas = (novo: NoutrasMaquinas) => {
  noutrasPeloMotor = novo;
};
