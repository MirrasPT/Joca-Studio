// JOCA: COFRE-SRV — a ferramenta MCP `joca_pay`, em qualquer chat do dono e só na máquina do
// cofre aberta. O modelo pede; o dono aprova com biometria; o cartão nunca passa pelo modelo.
import { JocaPayInput, JocaPayResult, OrchestratorMcpFailure } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Fiber from "effect/Fiber";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as McpInvocationContext from "../../../mcp/McpInvocationContext.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import { eChatDoDono } from "../../assistente/rotinas/ferramenta.ts";
import { pagamentosAqui } from "../JocaCofre.ts";

export const podePagarAqui = (
  scope: McpInvocationContext.McpInvocationScope | undefined,
): boolean => eChatDoDono(scope) && pagamentosAqui();

/** `McpSchema.EnabledWhen`: any owner's chat, on the vault machine with the vault open. */
const soNoChatPrincipalDoJocaNaMaquinaDoCofre = (): boolean => {
  const fiber = Fiber.getCurrent();
  return podePagarAqui(
    fiber
      ? Context.getOrUndefined(fiber.context, McpInvocationContext.McpInvocationContext)
      : undefined,
  );
};

const JocaPayTool = Tool.make("joca_pay", {
  description:
    "Pay at the open checkout with a card saved in Joca Studio; you never see the card. Fill the other checkout fields, take preview_snapshot, then pass tabId, the total shown, its currency, the shop, a card hint (name or last 4) and the refs of the card fields and the pay button. The owner approves in the app with biometrics; you get the outcome as a message. Never type card data yourself. If the bank then asks to confirm, call with action bank_wait and wait; never read SMS or codes.",
  parameters: JocaPayInput,
  success: JocaPayResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
  ],
})
  .annotate(Tool.Destructive, true)
  .annotate(McpSchema.EnabledWhen, soNoChatPrincipalDoJocaNaMaquinaDoCofre);

export const JocaPayToolkit = Toolkit.make(JocaPayTool);
