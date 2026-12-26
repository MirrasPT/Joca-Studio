// JOCA: REG — o que um item de turno ou um turno do fornecedor deixa no registo. Puro. Só estados
// terminais; nunca saídas de comandos, respostas do modelo nem o texto escrito em páginas.
import type {
  JocaLogEntry,
  JocaLogOrigin,
  OrchestrationV2ProviderTurn,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

import { limparArgumentosParaRegisto, limparParaRegisto } from "../segredos.ts";
import type { EntradaNova } from "../tipos.ts";

const TERMINAIS: ReadonlySet<string> = new Set(["completed", "failed", "cancelled", "interrupted"]);
export const eTerminal = (status: string) => TERMINAIS.has(status);

const resultadoDe = (status: string): JocaLogEntry["result"] =>
  status === "completed" ? "ok" : status === "failed" ? "failed" : "cancelled";

const acao = (texto: string) => limparParaRegisto(texto).slice(0, 200);

const quando = (item: {
  readonly completedAt: DateTime.Utc | null;
  readonly updatedAt: DateTime.Utc;
}) => DateTime.formatIso(item.completedAt ?? item.updatedAt);

export const entradaDoItem = (
  item: OrchestrationV2TurnItem,
  origem: JocaLogOrigin,
): EntradaNova | null => {
  if (!eTerminal(item.status)) return null;
  const base = {
    at: quando(item),
    origin: origem,
    actionKind: null,
    threadId: item.threadId,
  } as const;
  switch (item.type) {
    case "command_execution": {
      const falhou =
        item.status === "completed" &&
        ((item.exitCode !== undefined && item.exitCode !== 0) ||
          item.outputIndicatesFailure === true);
      return {
        ...base,
        kind: "command",
        action: acao(item.input),
        result: falhou ? "failed" : resultadoDe(item.status),
        ...(item.exitCode === undefined ? {} : { detail: `exit ${item.exitCode}` }),
      };
    }
    case "dynamic_tool": {
      const nome = item.toolName ?? "tool";
      const argumentos = limparArgumentosParaRegisto(nome, item.input);
      return {
        ...base,
        kind: "tool",
        action: acao(argumentos === "" ? nome : `${nome}: ${argumentos}`),
        result: resultadoDe(item.status),
      };
    }
    case "file_change":
      return {
        ...base,
        kind: "file",
        action: acao(`changed ${item.fileName}`),
        result: resultadoDe(item.status),
      };
    case "web_search":
      return {
        ...base,
        kind: "search",
        action: acao(`searched: ${(item.patterns ?? []).join(", ") || (item.title ?? "")}`),
        result: resultadoDe(item.status),
      };
    case "secret_request":
      return {
        ...base,
        kind: "secret",
        action: acao(`asked for a secret («${item.label}»)`),
        result:
          item.secretStatus === "saved"
            ? "ok"
            : item.secretStatus === "declined" || item.secretStatus === "cancelled"
              ? item.secretStatus
              : resultadoDe(item.status),
      };
    default:
      return null;
  }
};

/** A finished provider turn in a routine thread: one JOCA turn, with tokens when the count is complete. */
export const entradaDoTurno = (
  turn: OrchestrationV2ProviderTurn,
  origem: JocaLogOrigin,
): EntradaNova | null => {
  if (turn.status !== "completed") return null;
  const uso = turn.turnTokenUsage;
  const tokens =
    uso?.usageStatus === "complete"
      ? { inputTokens: uso.inputTokens, outputTokens: uso.outputTokens }
      : {};
  return {
    ...(turn.completedAt === null ? {} : { at: DateTime.formatIso(turn.completedAt) }),
    origin: origem,
    kind: "turn",
    action: "finished a turn",
    actionKind: null,
    result: "ok",
    ...(origem.type === "routine" && origem.threadId !== undefined
      ? { threadId: origem.threadId }
      : {}),
    cost: { jocaTurn: true, ...tokens },
  };
};
