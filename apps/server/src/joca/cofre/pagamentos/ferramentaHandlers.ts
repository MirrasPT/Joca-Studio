// JOCA: COFRE-SRV — o que `joca_pay` faz: volta a confirmar que é o chat principal do JOCA na
// máquina do cofre e passa o pedido ao serviço. Nunca devolve dados do cartão.
import { OrchestratorMcpFailure } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import * as McpInvocationContext from "../../../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../../../mcp/McpToolAccess.ts";
import { JocaPagamentos } from "../tipos.ts";
import { JocaPayToolkit, podePagarAqui } from "./ferramenta.ts";

const SO_AQUI = new OrchestratorMcpFailure({
  code: "capability_denied",
  message: "Payments run only on the vault machine, from JOCA's main chat.",
});
const SEM_SERVICO = new OrchestratorMcpFailure({
  code: "orchestration_error",
  message: "JOCA's payments are not available on this server.",
});

export const layer = McpToolAccess.toLayer(
  JocaPayToolkit,
  Effect.gen(function* () {
    const pagamentos = yield* Effect.serviceOption(JocaPagamentos);
    return {
      joca_pay: McpToolAccess.writes((input) =>
        Effect.gen(function* () {
          const scope = yield* McpInvocationContext.McpInvocationContext;
          if (!podePagarAqui(scope) || scope.thread === undefined) return yield* SO_AQUI;
          if (Option.isNone(pagamentos)) return yield* SEM_SERVICO;
          const threadId = scope.thread.threadId;
          if (input.action === "bank_wait") {
            if (input.paymentId === undefined) {
              return yield* new OrchestratorMcpFailure({
                code: "invalid_request",
                message: "bank_wait needs `paymentId`.",
              });
            }
            return yield* pagamentos.value.esperarBanco({ paymentId: input.paymentId, threadId });
          }
          return yield* pagamentos.value.pedir({ ...input, threadId });
        }),
      ),
    };
  }),
);
