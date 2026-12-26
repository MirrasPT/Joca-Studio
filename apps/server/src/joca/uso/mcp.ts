// JOCA: USO — cada chamada a uma ferramenta do `/mcp` (todas passam por `withToolSpans`) fica no
// registo local: nome, origem, fornecedor, chat, resultado e duração. Os argumentos e o resultado
// nunca se gravam. Sem configuração do servidor no contexto (testes), a chamada corre como no T3.
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";

import * as ServerConfig from "../../config.ts";
import * as McpInvocationContext from "../../mcp/McpInvocationContext.ts";
import {
  conhecerFerramenta,
  escreverUso,
  gravarFerramentasConhecidas,
  type OrigemDoUso,
} from "./registo.ts";

export const origemDaChamada = (
  scope: McpInvocationContext.McpInvocationScope | undefined,
): OrigemDoUso => {
  if (scope?.jocaRotina === true) return "rotina";
  if (scope?.thread?.subagent === true) return "subagente";
  if (scope?.thread !== undefined) return "agente";
  return "cliente";
};

const temErro = (valor: unknown): boolean =>
  typeof valor === "object" && valor !== null && (valor as { isError?: unknown }).isError === true;

const etiquetaDoErro = (cause: Cause.Cause<unknown>): string => {
  const erro = Option.getOrUndefined(Cause.findErrorOption(cause));
  const tag =
    typeof erro === "object" && erro !== null ? (erro as { _tag?: unknown })._tag : undefined;
  if (typeof tag === "string") return tag;
  return Cause.hasInterruptsOnly(cause) ? "interrompida" : "falha";
};

/** Called once per tool at registration, so the summary can list the tools never called. */
export const registarFerramentaNoUso = conhecerFerramenta;

export const comRegistoDeUso =
  <P, A, E, R>(nome: string, handle: (payload: P) => Effect.Effect<A, E, R>) =>
  (payload: P): Effect.Effect<A, E, R> =>
    Effect.gen(function* () {
      const config = Option.getOrUndefined(yield* Effect.serviceOption(ServerConfig.ServerConfig));
      if (config === undefined) return yield* handle(payload);
      const scope = Option.getOrUndefined(
        yield* Effect.serviceOption(McpInvocationContext.McpInvocationContext),
      );
      const agora = yield* DateTime.now;
      const inicio = DateTime.toEpochMillis(agora);
      const exit = yield* Effect.exit(handle(payload));
      const fim = yield* Clock.currentTimeMillis;
      const ok = Exit.isSuccess(exit) && !temErro(exit.value);
      escreverUso(config.stateDir, [
        {
          t: DateTime.formatIso(agora),
          tipo: "ferramenta",
          nome,
          origem: origemDaChamada(scope),
          ...(scope?.thread === undefined
            ? {}
            : {
                provider: String(scope.thread.providerInstanceId),
                threadId: String(scope.thread.threadId),
              }),
          ok,
          ...(ok ? {} : { erro: Exit.isFailure(exit) ? etiquetaDoErro(exit.cause) : "isError" }),
          ms: fim - inicio,
        },
      ]);
      gravarFerramentasConhecidas(config.stateDir);
      return yield* exit;
    });
