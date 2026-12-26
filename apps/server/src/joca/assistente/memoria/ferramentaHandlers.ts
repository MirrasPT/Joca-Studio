// JOCA: MEM — o que a ferramenta `joca_memory` faz: vê que memórias são as deste chat, trava ciclos de
// falhas e aplica o lote como «agent», ou deixa-o à espera quando vem de um bot ou de uma rotina. Uma
// falha nunca bloqueia a resposta à pessoa.
import { type JocaMemoryError, OrchestratorMcpFailure, type ThreadId } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";

import * as McpInvocationContext from "../../../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../../../mcp/McpToolAccess.ts";
import { entradaParaModelos } from "./ameacas.ts";
import { ehChatDoJoca, JocaMemoryToolkit } from "./ferramenta.ts";
import * as JocaMemoria from "./JocaMemoria.ts";
import { estaAberto, registarFalha, type Travao, TRAVAO_FECHADO } from "./travao.ts";

const SO_NO_JOCA = new OrchestratorMcpFailure({
  code: "capability_denied",
  message: "The memory is only for chats, not subagents.",
});
const SEM_SERVICO = new OrchestratorMcpFailure({
  code: "orchestration_error",
  message: "The memory is not available on this server.",
});
const TRAVADO = new OrchestratorMcpFailure({
  code: "capability_denied",
  message:
    "Memory calls stopped for this turn after 3 failures. Do not retry: answer the person now; they can edit memory in Joca Studio.",
});

const SEM_AMBITO = {
  global: "This chat has no global memory.",
  project: "This chat works in no project; save it as `global` or `assistant`.",
  assistant: "This chat has no assistant; save it as `global` or `project`.",
} as const;
const ILEGIVEL = new OrchestratorMcpFailure({
  code: "orchestration_error",
  message: "Could not tell which memory this chat uses.",
});

/** A full memory answers with all it holds, as models see it, for the agent to choose what to shorten. */
const mensagemDe = ({ message, reason, entries = [] }: JocaMemoryError) =>
  [
    message,
    ...(reason === "full" ? entries : []).map((entrada, indice) => `${indice + 1}. ${entrada}`),
  ].join("\n");

const ambitosDe = (memoria: JocaMemoria.JocaMemoria["Service"], threadId: ThreadId | undefined) =>
  (threadId === undefined ? Effect.succeed(null) : memoria.ambitosDoFio(threadId)).pipe(
    Effect.filterOrFail(
      (onde) => onde !== null,
      () => ILEGIVEL,
    ),
  );

export const layer = McpToolAccess.toLayer(
  JocaMemoryToolkit,
  Effect.gen(function* () {
    const memoria = yield* Effect.serviceOption(JocaMemoria.JocaMemoria);
    const travoes = yield* Ref.make(new Map<ThreadId, Travao>());
    const mudarTravao = (threadId: ThreadId, mudar: (travao: Travao) => Travao | undefined) =>
      Ref.update(travoes, (mapa) => {
        const seguinte = new Map(mapa);
        const novo = mudar(mapa.get(threadId) ?? TRAVAO_FECHADO);
        if (novo === undefined) seguinte.delete(threadId);
        else seguinte.set(threadId, novo);
        return seguinte;
      });
    return {
      // JOCA: FERRAMENTAS-PARA-TODOS
      joca_memory_read: McpToolAccess.reads(() =>
        Effect.gen(function* () {
          const scope = yield* McpInvocationContext.McpInvocationContext;
          if (!ehChatDoJoca(scope)) return yield* SO_NO_JOCA;
          if (Option.isNone(memoria)) return yield* SEM_SERVICO;
          const onde = yield* ambitosDe(memoria.value, scope.thread?.threadId);
          const lidos = yield* Effect.forEach(onde.ambitos, (ambito) =>
            memoria.value.lerAmbito(ambito).pipe(
              Effect.map(
                ({ files }) =>
                  [
                    ambito.type,
                    files.flatMap((file) => file.entries.map(entradaParaModelos)),
                  ] as const,
              ),
              Effect.mapError(
                (error) =>
                  new OrchestratorMcpFailure({
                    code: "orchestration_error",
                    message: error.message,
                  }),
              ),
            ),
          );
          return { global: [], ...Object.fromEntries(lidos) };
        }),
      ),
      joca_memory: McpToolAccess.writes((input) =>
        Effect.gen(function* () {
          const scope = yield* McpInvocationContext.McpInvocationContext;
          if (!ehChatDoJoca(scope) || scope.thread === undefined) return yield* SO_NO_JOCA;
          if (Option.isNone(memoria)) return yield* SEM_SERVICO;
          const threadId = scope.thread.threadId;
          const agora = yield* Clock.currentTimeMillis;
          const travao = (yield* Ref.get(travoes)).get(threadId) ?? TRAVAO_FECHADO;
          if (estaAberto(travao, agora)) return yield* TRAVADO;
          const falhou = <A>(effect: Effect.Effect<A, OrchestratorMcpFailure>) =>
            effect.pipe(
              Effect.tapError(() => mudarTravao(threadId, (atual) => registarFalha(atual, agora))),
            );
          const pedido = (message: string) =>
            new OrchestratorMcpFailure({ code: "invalid_request", message });
          const onde = yield* ambitosDe(memoria.value, threadId);
          const ambito = onde.ambitos.find((candidato) => candidato.type === input.scope);
          if (ambito === undefined) {
            return yield* falhou(Effect.fail(pedido(SEM_AMBITO[input.scope])));
          }
          let waitingForApproval: number | undefined;
          if (onde.soPropoe) {
            waitingForApproval = yield* falhou(
              memoria.value
                .proporPendentes(
                  input.operations.map(({ action, content, oldText }) => ({
                    scope: ambito,
                    action,
                    oldText: oldText ?? "",
                    ...(content === undefined ? {} : { content }),
                    evidence: "",
                  })),
                )
                .pipe(
                  Effect.mapError(
                    (error) =>
                      new OrchestratorMcpFailure({
                        code: "orchestration_error",
                        message: `The changes could not wait for the person's yes. ${error.message}`,
                      }),
                  ),
                ),
            );
            if (waitingForApproval < input.operations.length) {
              return yield* falhou(
                Effect.fail(
                  pedido(
                    `${waitingForApproval} of ${input.operations.length} changes wait for the person's yes. The others were left out: already there or waiting, not found, or they look like an instruction or a secret.`,
                  ),
                ),
              );
            }
          }
          const snapshot = yield* falhou(
            (onde.soPropoe
              ? memoria.value.lerAmbito(ambito)
              : memoria.value.aplicar({
                  scope: ambito,
                  operations: input.operations,
                  origem: "agent",
                  threadId,
                })
            ).pipe(Effect.mapError((error) => pedido(mensagemDe(error)))),
          );
          yield* mudarTravao(threadId, () => undefined);
          const file = snapshot.files[0]!;
          return {
            scope: input.scope,
            ...(waitingForApproval === undefined ? {} : { waitingForApproval }),
            used: file.used,
            limit: file.limit,
            entryCount: file.entries.length,
          };
        }),
      ),
    };
  }),
);
