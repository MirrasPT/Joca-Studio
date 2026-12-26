import type { JocaMemoryReview } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { alvoTitulo, motivoDaAmeaca, ocupacao, rotuloDaRevisao } from "./logica";

const agora = Date.parse("2026-11-30T12:00:00.000Z");
const revisao = (patch: Partial<JocaMemoryReview>) =>
  ({
    at: "2026-11-30T11:55:00.000Z",
    outcome: "saved",
    added: 2,
    queued: 0,
    ...patch,
  }) as JocaMemoryReview;

describe("ocupacao", () => {
  it("rounds the share of the limit in use", () => {
    expect(ocupacao(0, 2200)).toEqual({ percent: 0, label: "0% · 0 of 2200 characters" });
    expect(ocupacao(1474, 2200)).toEqual({ percent: 67, label: "67% · 1474 of 2200 characters" });
  });

  it("reads a zero limit as empty instead of dividing by zero", () => {
    expect(ocupacao(10, 0).percent).toBe(0);
  });
});

describe("motivoDaAmeaca", () => {
  it("names every threat", () => {
    expect(motivoDaAmeaca("hidden-instruction")).toBe("it looks like a hidden instruction");
    expect(motivoDaAmeaca("secret")).toBe("it looks like a secret");
    expect(motivoDaAmeaca("exfiltration")).toBe("it sends data elsewhere");
    expect(motivoDaAmeaca("invisible-characters")).toBe("it has invisible characters");
  });
});

describe("alvoTitulo", () => {
  it("titles both files", () => {
    expect(alvoTitulo({ target: "owner" })).toBe("About you");
    expect(alvoTitulo({ target: "notes" })).toBe("The assistant's notes");
  });
});

describe("rotuloDaRevisao", () => {
  it("has no line before the first review", () => {
    expect(rotuloDaRevisao(null, agora)).toBeNull();
  });

  it("describes each outcome", () => {
    expect(rotuloDaRevisao(revisao({}), agora)).toBe("Last review 5m ago: saved 2");
    expect(rotuloDaRevisao(revisao({ outcome: "nothing", added: 0 }), agora)).toBe(
      "Last review 5m ago: nothing new",
    );
    expect(rotuloDaRevisao(revisao({ outcome: "failed", detail: "Timed out." }), agora)).toBe(
      "Last review 5m ago failed: Timed out.",
    );
    expect(rotuloDaRevisao(revisao({ outcome: "failed" }), agora)).toBe(
      "Last review 5m ago failed: Unknown error",
    );
  });
});
