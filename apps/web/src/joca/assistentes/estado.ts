import type { JocaAssistant } from "@t3tools/contracts";

import type { EstadoDoChat } from "../navegacao/navegacao.logic";

export type EstadoDoAssistente =
  | "preparar"
  | "aApagar"
  | "porApagar"
  | "desligada"
  | "suspenso"
  | "mudou"
  | "espera"
  | "trabalhar"
  | "porLer"
  | "livre";

interface Sinais {
  readonly state: JocaAssistant["state"];
  readonly ligada: boolean;
  readonly suspenso: boolean;
  readonly mudou: boolean;
  readonly aApagar: boolean;
  readonly pedidos: number;
  readonly chat: EstadoDoChat | null;
}

/** What an assistant is doing, never stored: it comes from its permanent chat and its open requests. */
export function estadoDoAssistente(input: Sinais): EstadoDoAssistente {
  if (!input.ligada) return "desligada";
  if (input.state === "deleting") return input.aApagar ? "aApagar" : "porApagar";
  if (input.state === "creating") return "preparar";
  if (input.suspenso) return "suspenso";
  if (input.mudou) return "mudou";
  if (input.pedidos > 0 || input.chat === "espera") return "espera";
  if (input.chat === "trabalhar" || input.chat === "porLer") return input.chat;
  return "livre";
}

/** With its machine off, what it was doing when this device last heard from it, if anything. */
export function estadoAntesDeDesligar(input: Sinais): EstadoDoAssistente | null {
  if (input.ligada) return null;
  const antes = estadoDoAssistente({ ...input, ligada: true });
  return antes === "livre" ? null : antes;
}
