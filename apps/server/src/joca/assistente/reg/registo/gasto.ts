// JOCA: REG — o gasto que sai do registo: por rotina (corridas, chamadas ao modelo de decisão,
// turnos do JOCA e tokens) e por cartão no mês. Puro. Tokens que ninguém mediu ficam `null`.
import type { JocaLogEntry, JocaRoutineSpend, ScheduledTaskId } from "@t3tools/contracts";

const CONTAM_NO_MES: ReadonlySet<string> = new Set(["approved", "paid", "uncertain"]);

export const gastoPorRotina = (
  entradas: ReadonlyArray<JocaLogEntry>,
  rotinas: ReadonlyArray<{ readonly id: ScheduledTaskId; readonly name: string }>,
): Array<JocaRoutineSpend> =>
  rotinas.map((rotina) => {
    let runs = 0;
    let decisionCalls = 0;
    let jocaTurns = 0;
    let inputTokens: number | null = null;
    let outputTokens: number | null = null;
    for (const entrada of entradas) {
      if (entrada.origin.type !== "routine" || entrada.origin.routineId !== rotina.id) continue;
      if (entrada.kind === "routine") runs++;
      decisionCalls += entrada.cost?.decisionCalls ?? 0;
      if (entrada.kind !== "turn") continue;
      jocaTurns++;
      if (entrada.cost?.inputTokens !== undefined) {
        inputTokens = (inputTokens ?? 0) + entrada.cost.inputTokens;
      }
      if (entrada.cost?.outputTokens !== undefined) {
        outputTokens = (outputTokens ?? 0) + entrada.cost.outputTokens;
      }
    }
    return {
      routineId: rotina.id,
      name: rotina.name,
      runs,
      decisionCalls,
      jocaTurns,
      inputTokens,
      outputTokens,
    };
  });

/** Sum, per payment, of the last state when it is approved, paid or uncertain. */
export const gastoDoMes = (entradas: ReadonlyArray<JocaLogEntry>, cardId: string): number => {
  const ultimo = new Map<string, NonNullable<JocaLogEntry["payment"]>>();
  const ordenadas = entradas.toSorted((a, b) => a.at.localeCompare(b.at));
  for (const entrada of ordenadas) {
    if (entrada.payment?.cardId === cardId) ultimo.set(entrada.payment.paymentId, entrada.payment);
  }
  let total = 0;
  for (const pagamento of ultimo.values()) {
    if (CONTAM_NO_MES.has(pagamento.state)) total += pagamento.amountMinor;
  }
  return total;
};
