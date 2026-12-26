// JOCA: REG — o travão nas ferramentas do Joca Studio (`/mcp`), com qualquer fornecedor. Bloquear
// e Pedir respondem com um erro da ferramenta e o handler não corre. Sem travão registado, ou
// numa chamada sem fio, tudo fica como no T3.
// JOCA: JOCA-CHEFE — e, com ou sem travão, regista os trabalhadores que o chat do JOCA lança.
import { McpSchema } from "effect/ai";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import * as McpInvocationContext from "../../../../mcp/McpInvocationContext.ts";
import { registoDoChefe } from "../../chefe/registo.ts";
import { FERRAMENTAS_QUE_MOSTRAM } from "../../../permissoes/pagina.ts";
import { quemChama, recusaDoDono } from "../../../assistentes/guarda.ts";
import { QuemAbreOChat } from "../../../assistentes/quemAbre.ts";
import { eChatPrincipalDoJoca } from "../../rotinas/ferramenta.ts";
import type { PedidoAoTravao } from "../tipos.ts";
import { travaoDasRegras } from "./travaoRegisto.ts";

/** JOCA-CHEFE: a launch or send from JOCA's main chat makes that thread one of its workers. */
const registarTrabalhador = (
  nome: string,
  payload: unknown,
  resultado: unknown,
  scope: McpInvocationContext.McpInvocationScope | undefined,
): void => {
  if (nome !== "t3_thread_launch" && nome !== "t3_thread_send") return;
  if (scope?.thread === undefined || !eChatPrincipalDoJoca(scope)) return;
  registoDoChefe()?.registar({
    ferramenta: nome,
    argumentos: payload,
    resultado,
    jocaThreadId: scope.thread.threadId,
    ambienteLocal: scope.environmentId,
  });
};

const recusado = (text: string) =>
  new McpSchema.CallToolResult({ isError: true, content: [{ type: "text", text }] });

export const comRegrasDoJoca =
  <P, A, E, R>(nome: string, executar: (payload: P) => Effect.Effect<A, E, R>) =>
  (payload: P): Effect.Effect<A | McpSchema.CallToolResult, E, R> =>
    Effect.gen(function* () {
      const travao = travaoDasRegras();
      const scope = Option.getOrUndefined(
        yield* Effect.serviceOption(McpInvocationContext.McpInvocationContext),
      );
      const thread = scope?.thread;
      if (scope !== undefined) {
        const recusa = yield* recusaDoDono(nome, payload, scope);
        if (recusa !== null) return recusado(recusa);
      }
      const handle = (args: P) =>
        executar(args).pipe(
          Effect.provideService(QuemAbreOChat, scope === undefined ? undefined : quemChama(scope)),
        );
      if (travao === undefined || thread === undefined) {
        const resultado = yield* handle(payload);
        registarTrabalhador(nome, payload, resultado, scope);
        return resultado;
      }
      const pedido: PedidoAoTravao = {
        threadId: thread.threadId,
        superficie: "t3",
        ferramenta: nome,
        argumentos: payload,
      };
      const veredito = yield* Effect.promise(() => travao.decidir(pedido));
      if (veredito._tag !== "Permitir") {
        return recusado(veredito.motivo);
      }
      const resultado = yield* handle(payload);
      if (FERRAMENTAS_QUE_MOSTRAM.has(nome)) travao.observar(pedido, resultado);
      registarTrabalhador(nome, payload, resultado, scope);
      return resultado;
    });
