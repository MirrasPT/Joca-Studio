// Joca Studio (ROT): os avisos dos chats. O servidor é o único que os cria: um pedido por responder
// ou um fim de trabalho, pelo caminho das rotinas (silêncio, calados, aparelho em uso, segundo passo).
// O que já teve aviso ou já tinha acabado ao arrancar não volta a chamar; um pedido ainda aberto que
// nunca teve aviso chama uma vez.
import {
  eChatDoBot,
  type EnvironmentId,
  isListedThreadLineage,
  jocaPersonValue,
  type JocaNotice,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2ThreadShell,
  type RunId,
  type ThreadId,
} from "@t3tools/contracts";
import {
  projectThreadAwarenessV2,
  subagentUserWait,
  turnItemCanChangeUserWait,
} from "@t3tools/shared/agentAwareness";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FiberMap from "effect/FiberMap";

import { isSnoozed } from "../../orchestration-v2/ProjectionStore.ts";
import type * as ThreadManagementService from "../../orchestration-v2/ThreadManagementService.ts";
import type * as ServerSettings from "../../serverSettings.ts";
import { classificarPedidoDoFornecedor } from "../assistente/reg/regras/classificar.ts";
import type * as JocaAvisos from "../assistente/rotinas/avisos/JocaAvisos.ts";
import type { AvisoNovo } from "../assistente/rotinas/tipos.ts";
import { comConfirmacao, pedidoPorLer } from "./pedido.ts";

/** A run can end moments before its next one starts, and a rule can answer a request at once. */
const CONFIRMAR = Duration.seconds(5);
/** How many runs' first messages (to tell a routine's from the person's) and calls made are kept. */
const LEMBRADOS = 2000;

export interface FonteDosAvisosDosChats<E, R> {
  readonly environmentId: EnvironmentId;
  readonly threads: Pick<
    ThreadManagementService.ThreadManagementService["Service"],
    "getThreadShell" | "getThreadRecords" | "getShellSnapshot"
  >;
  readonly avisos: Pick<
    JocaAvisos.JocaAvisos["Service"],
    "criar" | "abertos" | "jaPedido" | "atualizar"
  >;
  readonly settings: Pick<ServerSettings.ServerSettingsService["Service"], "getSettings">;
  /** A chat or a run the routines report themselves: the notice is theirs. */
  readonly daRotina: (
    threadId: ThreadId,
    userMessageId: string | null,
  ) => Effect.Effect<boolean, E, R>;
  /** How many calls made are kept in memory; the tests lower it. */
  readonly lembrados?: number;
}

const prefixoDosPedidos = (threadId: ThreadId) => `chat:${threadId}:`;

const eDoChat = (aviso: JocaNotice) => aviso.source.chat === true && aviso.status === "open";

export const vigiarChats = Effect.fn("JocaAvisosDosChats.vigiar")(function* <E, R>(
  fonte: FonteDosAvisosDosChats<E, R>,
) {
  const { threads, avisos } = fonte;
  const porConfirmar = yield* FiberMap.make<string, void, never>();
  const desde = DateTime.toEpochMillis(yield* DateTime.now);
  const mensagens = new Map<RunId, string>();
  // Calls already made, oldest first. What is older than the newest forgotten never calls again.
  const chamados = new Map<string, number>();
  const teto = fonte.lembrados ?? LEMBRADOS;
  let piso = Number.NEGATIVE_INFINITY;

  const lembrar = (chave: string, quando: number) => {
    chamados.set(chave, quando);
    if (chamados.size <= teto) return;
    const [antiga, entao] = chamados.entries().next().value!;
    chamados.delete(antiga);
    // An undated wait says nothing about what came before it.
    if (Number.isFinite(entao)) piso = Math.max(piso, entao);
  };

  const chatDeCima = Effect.fnUntraced(function* (filho: OrchestrationV2ThreadShell) {
    const vistos = new Set<ThreadId>();
    let atual: OrchestrationV2ThreadShell | null = filho;
    while (atual !== null && !isListedThreadLineage(atual.lineage)) {
      const pai: ThreadId | null = atual.lineage.parentThreadId;
      if (pai === null || vistos.has(pai)) return null;
      vistos.add(pai);
      atual = yield* threads.getThreadShell(pai);
    }
    return atual;
  });

  const pedido = (
    chat: OrchestrationV2ThreadShell,
    resto: Pick<AvisoNovo, "body"> & Partial<AvisoNovo>,
  ): AvisoNovo => ({
    kind: "needsYou",
    title: chat.title,
    urgent: true,
    source: { type: "system", chat: true },
    target: { environmentId: null, threadId: chat.id },
    ...resto,
  });

  // A subagent or a side chat waits on the person: its chat speaks for it.
  const doFilho = Effect.fnUntraced(function* (shell: OrchestrationV2ThreadShell, cartao: boolean) {
    // A routine's subagent asking on a card is the routine's notice.
    if (cartao && (yield* fonte.daRotina(shell.id, null))) return null;
    const chat = yield* chatDeCima(shell);
    return chat === null || chat.archivedAt !== null
      ? null
      : pedido(chat, { body: "Precisa de ti num passo deste chat." });
  });

  const doCartao = Effect.fnUntraced(function* (
    shell: OrchestrationV2ThreadShell,
    request: NonNullable<OrchestrationV2ThreadShell["pendingRuntimeRequest"]>,
  ) {
    const threadId = shell.id;
    if (yield* fonte.daRotina(threadId, null)) return null;
    if (request.kind === "user_input") {
      return pedido(shell, {
        body: "Tem uma pergunta para ti.",
        action: { type: "question", threadId, requestId: request.id },
      });
    }
    const { turnItems } = yield* threads.getThreadRecords(threadId, ["turnItems"], {
      turnItemRequestIds: [request.id],
      turnItemTypes: ["approval_request"],
    });
    const item = turnItems.find((turnItem) => turnItem.type === "approval_request");
    const passo = item?.type === "approval_request" ? item : undefined;
    const texto = passo?.prompt ?? passo?.reason;
    const tipo = classificarPedidoDoFornecedor({
      requestKind: passo?.requestKind ?? request.kind,
      prompt: texto,
      appName: passo?.appName,
    });
    return pedido(shell, {
      body: texto ?? "Abre o chat para ver o pedido.",
      action: { type: "approval", threadId, requestId: request.id },
      ...comConfirmacao(tipo),
      ...(pedidoPorLer(item) ? { incomplete: true } : {}),
    });
  });

  const doFim = Effect.fnUntraced(function* (
    shell: OrchestrationV2ThreadShell,
    runId: RunId,
    acabouMs: number,
    falhou: boolean,
  ) {
    // Read after it ended and before the notice was born: there is nothing left to tell.
    if (shell.lastVisitedAt != null && DateTime.toEpochMillis(shell.lastVisitedAt) >= acabouMs) {
      return null;
    }
    if (yield* fonte.daRotina(shell.id, mensagens.get(runId) ?? null)) return null;
    const preferencias = yield* fonte.settings.getSettings;
    const soQuandoPrecisa =
      jocaPersonValue(preferencias.jocaPerson, "notificationsOnlyWhenNeeded") === true;
    const aviso: AvisoNovo = {
      kind: "done",
      title: shell.title,
      body: falhou ? "Falhou." : "Acabou.",
      urgent: false,
      source: { type: "system", chat: true },
      target: { environmentId: null, threadId: shell.id },
      ...(falhou ? { failed: true } : {}),
      ...(soQuandoPrecisa && !falhou ? { soNoSino: true } : {}),
    };
    return aviso;
  });

  /**
   * What this chat calls the person for right now, if anything: the call's name read from its state
   * alone, so what was already called asks nothing else. `novo` builds it, or finds it is not theirs.
   */
  const ver = (shell: OrchestrationV2ThreadShell) => {
    const threadId = shell.id;
    const request = shell.pendingRuntimeRequest;
    const pedidoEm = request === null ? Number.NaN : DateTime.toEpochMillis(request.createdAt);
    const espera = subagentUserWait(shell);
    if (espera !== null) {
      const cartao = espera.id === request?.id;
      return {
        chave: `${prefixoDosPedidos(threadId)}${espera.id}`,
        eUmPedido: true,
        // The mark's time ends the id; an undated one is NaN, never "older than the floor".
        quando: cartao ? pedidoEm : Date.parse(espera.id.split("@")[1] ?? ""),
        novo: doFilho(shell, cartao),
      };
    }
    if (!isListedThreadLineage(shell.lineage)) return null;
    if (request !== null && request.kind !== "auth_refresh") {
      return {
        chave: `${prefixoDosPedidos(threadId)}${request.id}`,
        eUmPedido: true,
        quando: pedidoEm,
        novo: doCartao(shell, request),
      };
    }
    const estado = projectThreadAwarenessV2({
      environmentId: fonte.environmentId,
      project: { title: "" },
      thread: shell,
    });
    if (estado?.phase === "waiting_for_input") {
      const tarefa = shell.pendingBackgroundTasks?.find((item) => item.needsUserAction === true);
      if (tarefa === undefined) return null;
      const marca = tarefa.needsUserActionAt ?? "";
      return {
        chave: `${prefixoDosPedidos(threadId)}${tarefa.taskId}@${marca}`,
        eUmPedido: true,
        quando: Date.parse(marca),
        novo: Effect.succeed(pedido(shell, { body: "Espera por ti." })),
      };
    }
    if (estado?.phase !== "completed" && estado?.phase !== "failed") return null;
    // Who launched a bot hears how it ended; the person sees what comes of it.
    if (eChatDoBot(shell)) return null;
    const acabouEm = shell.latestRunCompletedAt;
    const runId = shell.latestRunId;
    if (acabouEm == null || runId == null) return null;
    const acabouMs = DateTime.toEpochMillis(acabouEm);
    if (acabouMs <= desde) return null;
    const adiadoDepois =
      shell.snoozedAt != null && acabouMs < DateTime.toEpochMillis(shell.snoozedAt);
    if (!adiadoDepois && isSnoozed(shell, acabouMs)) return null;
    return {
      chave: `chat:${threadId}:${runId}`,
      eUmPedido: false,
      quando: acabouMs,
      novo: doFim(shell, runId, acabouMs, estado.phase === "failed"),
    };
  };

  const marcarVisto = (id: string) =>
    avisos.atualizar(id, (aviso) =>
      aviso.status === "open" ? { ...aviso, status: "seen" } : aviso,
    );

  // What was answered, read or overtaken by new work leaves every device, and so does all of a chat
  // that was archived or deleted (`shell` null). Asked of memory: most events close nothing.
  const fechar = Effect.fnUntraced(function* (
    threadId: ThreadId,
    shell: OrchestrationV2ThreadShell | null,
    atual: string | null,
  ) {
    const lido = shell?.lastVisitedAt == null ? null : DateTime.toEpochMillis(shell.lastVisitedAt);
    const passados = (yield* avisos.abertos).filter((aviso) => {
      if (!eDoChat(aviso)) return false;
      const meu = aviso.id.startsWith(prefixoDosPedidos(threadId));
      if (shell === null) return meu || aviso.target?.threadId === threadId;
      if (aviso.kind === "needsYou") return meu && aviso.id !== atual;
      return (
        aviso.target?.threadId === threadId &&
        (shell.activeRunId != null || (lido !== null && lido >= Date.parse(aviso.createdAt)))
      );
    });
    yield* Effect.forEach(passados, (aviso) => marcarVisto(aviso.id), { discard: true });
  });

  /** An open notice that already says it: a request of this chat, or the workers' watch. */
  const jaDito = Effect.fnUntraced(function* (novo: AvisoNovo) {
    if (novo.kind !== "done") return false;
    const chat = novo.target?.threadId;
    return (yield* avisos.abertos).some(
      (aviso) =>
        aviso.target?.threadId === chat &&
        (aviso.kind === "needsYou" || aviso.source.type === "workers"),
    );
  });

  const semFalhar =
    (threadId: ThreadId | null) =>
    <X, E2, R2>(effect: Effect.Effect<X, E2, R2>) =>
      effect.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Could not tell the person about a chat", { threadId, cause }),
        ),
      );

  const olhar = Effect.fnUntraced(function* (threadId: ThreadId) {
    const shell = yield* threads.getThreadShell(threadId);
    // An archived or deleted chat calls for nothing.
    return shell === null || shell.archivedAt !== null
      ? { shell: null, facto: null }
      : { shell, facto: ver(shell) };
  });

  // Still true a moment later: only then does it become a notice.
  const confirmar = Effect.fnUntraced(function* (threadId: ThreadId, chave: string) {
    yield* Effect.sleep(CONFIRMAR);
    const { facto } = yield* olhar(threadId);
    if (facto === null || facto.chave !== chave) return;
    if (!(facto.eUmPedido && (yield* avisos.jaPedido(chave)))) {
      const novo = yield* facto.novo;
      if (novo !== null && !(yield* jaDito(novo))) yield* avisos.criar({ ...novo, chave });
    }
    lembrar(chave, facto.quando);
  });

  const examinar = Effect.fnUntraced(function* (threadId: ThreadId) {
    const { shell, facto } = yield* olhar(threadId);
    yield* fechar(threadId, shell, facto?.chave ?? null);
    if (facto === null || chamados.has(facto.chave) || facto.quando <= piso) return;
    yield* FiberMap.run(
      porConfirmar,
      facto.chave,
      confirmar(threadId, facto.chave).pipe(semFalhar(threadId)),
      { onlyIfMissing: true },
    );
  });

  const rever = (threadId: ThreadId) => examinar(threadId).pipe(semFalhar(threadId));

  /**
   * What was asked while the server was off, or just before: it is still waiting. And what a notice
   * still asks for may be gone without anybody seeing it go: closing it forgets the text it keeps.
   */
  const arrancar = Effect.gen(function* () {
    const { threads: shells } = yield* threads.getShellSnapshot({ location: "active" });
    const abertos = (yield* avisos.abertos).filter(eDoChat);
    const comAviso = abertos.flatMap((aviso) => aviso.target?.threadId ?? []);
    // A helper's notice aims at the chat above it, and only its name says which helper it was.
    const nomeados = shells.filter(({ id }) =>
      abertos.some((aviso) => aviso.id.startsWith(prefixoDosPedidos(id))),
    );
    const aPedir = shells.filter((shell) => ver(shell)?.eUmPedido === true);
    yield* Effect.forEach(
      new Set([...comAviso, ...[...nomeados, ...aPedir].map(({ id }) => id)]),
      rever,
      { discard: true },
    );
  }).pipe(semFalhar(null));

  const aoEvento = (event: OrchestrationV2DomainEvent) => {
    switch (event.type) {
      case "run.updated":
        if (mensagens.size >= LEMBRADOS) mensagens.delete(mensagens.keys().next().value!);
        mensagens.set(event.payload.id, event.payload.userMessageId);
        return rever(event.threadId);
      case "run.created":
      case "runtime-request.updated":
      case "subagent.updated":
      case "provider-thread.updated":
      case "thread.visited":
      case "thread.visit-recorded":
      case "thread.archived":
      case "thread.deleted":
        return rever(event.threadId);
      case "turn-item.updated":
        return turnItemCanChangeUserWait(event.payload) ? rever(event.threadId) : Effect.void;
      default:
        return Effect.void;
    }
  };

  return { aoEvento, arrancar, assente: FiberMap.awaitEmpty(porConfirmar) };
});
