// JOCA: REG
import { type JocaLogEntry, ScheduledTaskId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { gastoDoMes, gastoPorRotina } from "./gasto.ts";

const rotinaId = ScheduledTaskId.make("task-1");
const origem = { type: "routine", routineId: rotinaId, name: "Página" } as const;
let seq = 0;
const entrada = (extra: Partial<JocaLogEntry>): JocaLogEntry => ({
  id: `e${++seq}`,
  at: `2026-11-30T10:00:${String(seq).padStart(2, "0")}.000Z`,
  origin: origem,
  kind: "routine",
  action: "corrida",
  actionKind: null,
  result: "skipped",
  ...extra,
});

const pagamento = (paymentId: string, state: "approved" | "paid" | "declined", minor = 1000) =>
  entrada({
    origin: { type: "system" },
    kind: "payment",
    actionKind: "pay",
    result: "ok",
    payment: { paymentId, cardId: "c1", amountMinor: minor, currency: "EUR", state },
  });

describe("spend per routine", () => {
  it("counts runs, decision calls, JOCA turns and tokens", () => {
    const entradas = [
      entrada({}),
      entrada({ cost: { decisionCalls: 2 } }),
      entrada({ result: "sent" }),
      entrada({
        kind: "turn",
        result: "ok",
        cost: { jocaTurn: true, inputTokens: 1200, outputTokens: 300 },
      }),
      entrada({ origin: { type: "watch" }, kind: "watch" }),
    ];
    expect(gastoPorRotina(entradas, [{ id: rotinaId, name: "Página" }])).toEqual([
      {
        routineId: rotinaId,
        name: "Página",
        runs: 3,
        decisionCalls: 2,
        jocaTurns: 1,
        inputTokens: 1200,
        outputTokens: 300,
      },
    ]);
  });

  it("leaves tokens unknown when no turn brought them", () => {
    const [gasto] = gastoPorRotina([entrada({})], [{ id: rotinaId, name: "Página" }]);
    expect(gasto?.inputTokens).toBeNull();
    expect(gasto?.outputTokens).toBeNull();
  });
});

describe("spend of the month", () => {
  it("counts each payment once, by its last state", () => {
    expect(
      gastoDoMes(
        [
          pagamento("p1", "approved"),
          pagamento("p1", "paid"),
          pagamento("p2", "approved", 500),
          pagamento("p2", "declined", 500),
        ],
        "c1",
      ),
    ).toBe(1000);
    expect(gastoDoMes([pagamento("p1", "paid")], "outro")).toBe(0);
  });
});
