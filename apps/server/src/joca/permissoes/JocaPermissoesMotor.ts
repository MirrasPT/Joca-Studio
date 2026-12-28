/**
 * Codex, Gemini and the others have no hook before a tool runs: they ask. This answers for the
 * chats of an assistant, at once: yes to local work and to what is already allowed, no to the
 * rest, which then follows the same path as every other request. In a normal chat it answers only
 * for what the GitHub rule sends to the owner; everything else stays with the person in the chat.
 */
import {
  CommandId,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2ProviderRef,
  type OrchestrationV2RuntimeRequest,
  OrchestrationV2RuntimeRequestJson,
  type OrchestrationV2TurnItem,
  type ProviderRequestKind,
  type RuntimeRequestId,
  type ThreadId,
} from "@t3tools/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import * as Orchestrator from "../../orchestration-v2/Orchestrator.ts";
import * as ThreadManagementService from "../../orchestration-v2/ThreadManagementService.ts";
import { forkParked } from "../../serverActivation.ts";
import type { PedidoAoTravao, VereditoDoTravao } from "../assistente/reg/tipos.ts";
import { chamadaDoClaude } from "../assistente/reg/regras/claude.ts";
import { travaoDasRegras } from "../assistente/reg/regras/travaoRegisto.ts";
import { eFioRestritoDoJoca, idDoProjetoDoJoca } from "../assistente/rotinas/projeto.ts";
import * as JocaAssistentes from "../assistentes/JocaAssistentes.ts";
import { dizerAoFio } from "../copias/guardados.ts";
import { acaoNoGithub, comoTerminal } from "../github/chamada.ts";
import { chamadaPorMcp } from "../github/chamadasMcp.ts";
import { regraDoGithub } from "../github/regraRegisto.ts";
import { lerPasso, semPasso } from "./chamadaDoFornecedor.ts";
import { MOTIVO_ERRO, MOTIVO_SEM_REGRA, PEDE_DE_OUTRA_FORMA } from "./frases.ts";
import * as JocaPermissoes from "./JocaPermissoes.ts";

const emTexto = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const decodeRuntimeRequest = Schema.decodeUnknownEffect(
  Schema.fromJsonString(OrchestrationV2RuntimeRequestJson),
);

/** A step is stored right beside its request; past this it is not coming. */
const ESPERA_PELO_PASSO = Duration.seconds(3);
/** With nothing waiting it asks nobody. */
const VER_RESPOSTAS = Duration.seconds(5);

/** Their approval requests do not name the call, so its end cannot be told from another's. */
const SEM_NOME = new Set<string>(["opencode", "pi", "muse"]);
const PAROU = new Set<string>(["failed", "cancelled", "interrupted"]);
const ACABOU = new Set<string>(["completed", ...PAROU]);

const chamadaDe = (ref: OrchestrationV2ProviderRef | null): string | undefined =>
  !ref || SEM_NOME.has(ref.driver) ? undefined : (ref.nativeId ?? undefined);

/** A command is over, failed or not: what its «sim» did not use is gone. */
const acabou = (threadId: ThreadId, item: OrchestrationV2TurnItem): Effect.Effect<void> => {
  if (item.type !== "command_execution" && item.type !== "dynamic_tool") return Effect.void;
  const ref = item.nativeItemRef;
  // Claude's own hooks say it, and know which command goes on in the background.
  if (!ACABOU.has(item.status) || !ref || ref.driver === "claudeAgent") return Effect.void;
  const chamada = chamadaDe(ref);
  // Without a name, any other tool of theirs ending would pass for a command.
  if (chamada === undefined && item.type !== "command_execution") return Effect.void;
  return regraDoGithub()?.comandoAcabou(threadId, chamada, false) ?? Effect.void;
};

export const make = Effect.gen(function* () {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const assistentes = yield* JocaAssistentes.JocaAssistentes;
  const permissoes = yield* JocaPermissoes.JocaPermissoes;
  const random = yield* SecureRandom.SecureRandom;
  const idDoJoca = yield* idDoProjetoDoJoca;
  const scope = yield* Effect.scope;
  const sql = yield* Effect.serviceOption(SqlClient.SqlClient);

  // The orchestrator refuses the whole answer when the provider takes no feedback.
  const explicaSe = ({ responseCapability }: OrchestrationV2RuntimeRequest) =>
    responseCapability.type === "live" && responseCapability.supportsFeedback === true;

  /** What each chat was last told to write another way, so the same request does not go round. */
  const ditos = new Map<ThreadId, string>();
  const dizerComo = Effect.fn("JocaPermissoesMotor.dizerComo")(function* (
    threadId: ThreadId,
    motivo: string,
    pergunta: string,
  ) {
    const dito = `${motivo}\n${pergunta}`;
    if (ditos.get(threadId) === dito) return;
    ditos.set(threadId, dito);
    const id = `joca-permissoes:${yield* random.uuidV4().pipe(Effect.orDie)}`;
    yield* dizerAoFio(sql, threads, { threadId, id, texto: `[Joca Studio] ${motivo}` });
  });

  const responder = Effect.fn("JocaPermissoesMotor.responder")(function* (
    threadId: ThreadId,
    request: OrchestrationV2RuntimeRequest,
    recusa: string | null,
  ) {
    const id = yield* random.uuidV4().pipe(Effect.orDie);
    const explica = explicaSe(request);
    yield* threads.dispatch({
      type: "runtime-request.respond",
      commandId: CommandId.make(`joca-permissoes:${id}`),
      threadId,
      requestId: request.id,
      ...(recusa === null
        ? { decision: "accept" as const }
        : { decision: "decline" as const, ...(explica ? { feedback: recusa } : {}) }),
    });
  });

  const responderCom = (
    threadId: ThreadId,
    request: OrchestrationV2RuntimeRequest,
    veredito: VereditoDoTravao,
  ) => responder(threadId, request, veredito._tag === "Permitir" ? null : veredito.motivo);

  /** The request names the files; the change itself is a step of its own, told just before. */
  const oQueEscreve = Effect.fnUntraced(function* (
    threadId: ThreadId,
    { runId, nativeItemRef }: Pick<OrchestrationV2TurnItem, "runId" | "nativeItemRef">,
  ) {
    const nome = nativeItemRef?.nativeId ?? null;
    if (nome === null) return undefined;
    const { turnItems } = yield* threads.getThreadRecords(threadId, ["turnItems"], {
      turnItemRunIds: [runId],
      turnItemTypes: ["file_change"],
    });
    return turnItems.flatMap((passo) =>
      passo.type === "file_change" && passo.nativeItemRef?.nativeId === nome && passo.diffStr
        ? [passo.diffStr]
        : [],
    )[0];
  });

  /** Requests that came before their step, each waiting for it. */
  const aEspera = new Map<RuntimeRequestId, Deferred.Deferred<void>>();

  const passoDe = Effect.fnUntraced(function* (threadId: ThreadId, id: RuntimeRequestId) {
    const { turnItems } = yield* threads.getThreadRecords(threadId, ["turnItems"], {
      turnItemRequestIds: [id],
      turnItemTypes: ["approval_request"],
    });
    return turnItems.find((candidato) => candidato.type === "approval_request");
  });

  const decidir = Effect.fn("JocaPermissoesMotor.decidir")(
    function* (
      threadId: ThreadId,
      request: OrchestrationV2RuntimeRequest & { readonly kind: ProviderRequestKind },
      item: Extract<OrchestrationV2TurnItem, { type: "approval_request" }> | undefined,
    ) {
      const autoridade = yield* assistentes.autoridadeDoFio(threadId);
      // JocaRotinasMotor still answers for JOCA's own routines and restricted chats.
      const projeto = yield* idDoJoca;
      if (Option.isSome(projeto)) {
        const shell = yield* threads.getThreadShell(threadId);
        if (shell !== null && eFioRestritoDoJoca(shell, projeto.value)) return;
      }
      // In a normal chat the person answers it there.
      if (item === undefined && autoridade.tipo === "nenhuma") return;
      const requestKind = item?.requestKind ?? request.kind;
      const diff =
        item?.requestKind === "file-change" ? yield* oQueEscreve(threadId, item) : undefined;
      const argumentos =
        item === undefined
          ? semPasso(requestKind)
          : autoridade.tipo === "nenhuma"
            ? { requestKind, prompt: item.prompt, appName: item.appName, diff }
            : lerPasso(item, diff);
      // A tool of an MCP server is read as Claude's is: its name and what it was given.
      const porMcp = chamadaPorMcp(request.id);
      const chamada = item?.requestKind === "command" ? chamadaDe(item.nativeItemRef) : undefined;
      const pedido: PedidoAoTravao =
        porMcp === undefined
          ? {
              threadId,
              superficie: "fornecedor",
              ferramenta: requestKind,
              argumentos,
              ...(chamada === undefined ? {} : { chamada }),
            }
          : {
              threadId,
              superficie: "claude",
              ferramenta: porMcp.ferramenta,
              argumentos: porMcp.argumentos,
            };
      if (autoridade.tipo === "nenhuma") {
        const doYolo = yield* permissoes.passaEmYolo(pedido, {
          soPelaRegra: porMcp?.soPelaRegra === true,
        });
        if (doYolo !== null) return yield* responderCom(threadId, request, doYolo);
        const precisaDoDono = yield* acaoNoGithub(pedido).pipe(
          Effect.map((acao) => acao !== null),
          Effect.catchCause(() => Effect.succeed(true)),
        );
        if (!precisaDoDono) {
          if (porMcp?.soPelaRegra === true) yield* responder(threadId, request, null);
          return;
        }
        // The same brake as Claude's: one notice, spent once.
        const travao = travaoDasRegras();
        const veredito =
          travao === undefined
            ? ({ _tag: "Bloquear", motivo: MOTIVO_SEM_REGRA } as const)
            : yield* Effect.promise(() => travao.decidir(comoTerminal(pedido)));
        yield* responderCom(threadId, request, veredito);
        return;
      }
      const avaliacao = yield* permissoes.avaliar(pedido).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Could not judge a provider's request; declining it", {
            threadId,
            cause,
          }).pipe(Effect.as({ _tag: "Bloquear", motivo: MOTIVO_ERRO } as const)),
        ),
      );
      if (avaliacao._tag === "Fora") return;
      yield* responderCom(threadId, request, avaliacao);
      if (
        avaliacao._tag === "Bloquear" &&
        PEDE_DE_OUTRA_FORMA.has(avaliacao.motivo) &&
        !explicaSe(request)
      ) {
        yield* dizerComo(threadId, avaliacao.motivo, emTexto(argumentos));
      }
    },
    (effect, threadId, request) =>
      effect.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Could not answer a provider's request", { threadId, cause }).pipe(
            // In a normal chat it stays on the chat's own card. An assistant's is never left there:
            // that card knows nothing of what the person never allows.
            Effect.andThen(assistentes.autoridadeDoFio(threadId)),
            Effect.flatMap(({ tipo }) =>
              tipo === "nenhuma" ? Effect.void : responder(threadId, request, MOTIVO_ERRO),
            ),
            Effect.catchCause((outra) =>
              Effect.logWarning("Could not decline a provider's request", {
                threadId,
                cause: outra,
              }),
            ),
          ),
        ),
      ),
  );

  const peloYoloNoClaude = Effect.fnUntraced(
    function* (threadId: ThreadId, request: OrchestrationV2RuntimeRequest) {
      const nome = request.nativeRequestRef?.nativeId;
      const chamada = nome ? chamadaDoClaude(nome) : undefined;
      if (chamada?.threadId !== threadId) return;
      const doYolo = yield* permissoes.passaEmYolo(chamada);
      if (doYolo !== null) yield* responderCom(threadId, request, doYolo);
    },
    Effect.catchCause((cause) =>
      Effect.logWarning("Could not answer what Claude asks in YOLO mode", { cause }),
    ),
  );

  /**
   * Claude is judged before each tool runs, by its hook. What it still asks here was already let
   * through there: judging it again would ask twice for the same call, without end. Only YOLO mode
   * has a word on it, when the owner has yet to confirm whose turn it is.
   */
  const tratarPedidoDoFornecedor = Effect.fn("JocaPermissoesMotor.tratarPedidoDoFornecedor")(
    function* (threadId: ThreadId, request: OrchestrationV2RuntimeRequest) {
      const { kind } = request;
      if (kind === "user_input" || kind === "auth_refresh" || kind === "dynamic_tool_call") return;
      if (request.nativeRequestRef?.driver === "claudeAgent") {
        return yield* peloYoloNoClaude(threadId, request);
      }
      const pedido = { ...request, kind };
      const veio = yield* Deferred.make<void>();
      // Before looking, so that a step stored in between is not missed.
      aEspera.set(request.id, veio);
      const item = yield* passoDe(threadId, request.id).pipe(Effect.option);
      if (Option.isSome(item) && item.value !== undefined) {
        aEspera.delete(request.id);
        return yield* decidir(threadId, pedido, item.value);
      }
      // Apart, or the step it waits for would never be read.
      yield* Deferred.await(veio).pipe(
        Effect.timeoutOption(ESPERA_PELO_PASSO),
        Effect.andThen(passoDe(threadId, request.id)),
        Effect.catchCause((cause) =>
          Effect.logWarning("Could not read the step of a provider's request", {
            threadId,
            cause,
          }).pipe(Effect.as(undefined)),
        ),
        Effect.flatMap((passo) => decidir(threadId, pedido, passo)),
        Effect.ensuring(Effect.sync(() => aEspera.delete(request.id))),
        Effect.forkIn(scope),
      );
    },
  );

  /** YOLO mode was just turned on: what already waits in the chats' own cards is looked at again. */
  const verOsQueEsperam = Effect.gen(function* () {
    if (Option.isNone(sql)) return;
    const linhas = yield* sql.value<{ readonly threadId: ThreadId; readonly pedido: string }>`
      SELECT thread_id AS "threadId", payload_json AS pedido
      FROM orchestration_v2_projection_runtime_requests
      WHERE status = 'pending'
    `;
    for (const { threadId, pedido } of linhas) {
      if (!(yield* permissoes.emYolo(threadId))) continue;
      const request = yield* decodeRuntimeRequest(pedido);
      const { kind, nativeRequestRef: ref } = request;
      if (ref?.driver === "claudeAgent") {
        yield* peloYoloNoClaude(threadId, request);
      } else if (kind !== "user_input" && kind !== "auth_refresh" && kind !== "dynamic_tool_call") {
        const item = yield* passoDe(threadId, request.id);
        if (item !== undefined) yield* decidir(threadId, { ...request, kind }, item);
      }
    }
  }).pipe(
    Effect.catchCause((cause) =>
      Effect.logWarning("Could not answer what waited before YOLO mode", { cause }),
    ),
    Effect.withSpan("JocaPermissoesMotor.verOsQueEsperam"),
  );

  const aoEvento = (event: OrchestrationV2DomainEvent): Effect.Effect<void> => {
    if (event.type === "turn-item.updated") {
      const veio =
        event.payload.type === "approval_request"
          ? aEspera.get(event.payload.requestId)
          : undefined;
      if (veio !== undefined) return Effect.asVoid(Deferred.succeed(veio, undefined));
      const { status, runId, nativeItemRef: ref } = event.payload;
      // The steps of Claude's subagents (no run) are also closed while it goes on with them, so
      // they say nothing of their commands: ClaudeAdapter.ts tells when those are over.
      const deSubagente = runId === null || event.payload.type === "subagent";
      if (ref?.driver === "claudeAgent" && deSubagente) return Effect.void;
      // Its hooks say nothing of a command that ended because Claude was stopped.
      return ref?.driver === "claudeAgent" && ref.nativeId && PAROU.has(status)
        ? Effect.andThen(
            permissoes.comandoParou(ref.nativeId, true),
            regraDoGithub()?.comandoAcabou(event.threadId, ref.nativeId, false) ?? Effect.void,
          )
        : acabou(event.threadId, event.payload);
    }
    if (event.type === "run.updated" && ACABOU.has(event.payload.status)) {
      const quando = event.payload.completedAt ?? event.occurredAt;
      return permissoes.voltaAcabou(event.threadId, DateTime.toEpochMillis(quando));
    }
    return event.type === "runtime-request.updated" && event.payload.status === "pending"
      ? tratarPedidoDoFornecedor(event.threadId, event.payload)
      : Effect.void;
  };

  const start = Effect.fn("JocaPermissoesMotor.start")(function* () {
    yield* forkParked(Stream.runForEach(orchestrator.streamDomainEvents, aoEvento));
    yield* forkParked(Stream.runForEach(permissoes.yoloLigado, () => verOsQueEsperam));
    // What the person answered on another machine, for the chats of its assistants here.
    yield* forkParked(permissoes.verRespostas.pipe(Effect.repeat(Schedule.spaced(VER_RESPOSTAS))));
  });

  return { start, tratarPedidoDoFornecedor, aoEvento, verOsQueEsperam };
});
