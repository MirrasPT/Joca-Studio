import { DEFAULT_SERVER_SETTINGS, ProviderInstanceId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  calculateThirdPartyCost,
  formatMinorUnits,
  JOCA_THIRD_PARTY_PRICING,
  lookupThirdPartyRate,
  microsToMinorUnits,
  minorUnitsToMicros,
  accountBilling,
  providerBilling,
  resolveJocaCleanupModelSelection,
  resolveJocaFastModelSelection,
  resolveJocaTextModelSelection,
  resolveJocaWriterModelSelection,
} from "./jocaGasto.ts";

describe("jocaGasto shared pricing and formatting", () => {
  it("documents a verified date and official URL on every third-party price", () => {
    expect(JOCA_THIRD_PARTY_PRICING.length).toBeGreaterThan(0);
    for (const entry of JOCA_THIRD_PARTY_PRICING) {
      expect(entry.verifiedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(entry.sourceUrl).toMatch(/^https:\/\//);
    }
  });

  it("computes exact integer costs from verified rates and leaves unknown models null", () => {
    // Gemini 2.5 Flash-Lite: $0.10 / 1M input + $0.40 / 1M output -> 1M input + 1M output = $0.50 = 50 cents
    const gemini = calculateThirdPartyCost("gemini", "gemini-2.5-flash-lite", {
      inputTokens: 1_000_000,
      outputTokens: 1_000_000,
    });
    expect(gemini).toEqual({
      currency: "USD",
      micros: 500_000n,
      minorUnits: 50,
    });

    // Gemini 3.5 Flash-Lite: 5-min screen recording (~77,400 input + 1,000 output) -> ~2.57 cents -> 3 cents
    const screen = calculateThirdPartyCost("gemini", "gemini-3.5-flash-lite", {
      inputTokens: 77_400,
      outputTokens: 1_000,
    });
    expect(screen?.currency).toBe("USD");
    expect(screen?.minorUnits).toBe(3);

    // Unknown model MUST return null (never 0, never invented)
    expect(
      calculateThirdPartyCost("unknown-provider", "mystery-model", {
        inputTokens: 100_000,
        outputTokens: 10_000,
      }),
    ).toBeNull();
    expect(lookupThirdPartyRate("unknown", "none")).toBeNull();
    // Missing token counts on a known model also stays unknown (null)
    expect(calculateThirdPartyCost("openai", "gpt-6-luna", {})).toBeNull();
  });

  it("charges cached input once, at the cache's own rate", () => {
    // 1M input of which 800k cached: 200k x $0.10 + 800k x $0.01 = $0.028
    expect(
      calculateThirdPartyCost("openai", "gpt-6-luna", {
        inputTokens: 1_000_000,
        cachedInputTokens: 800_000,
      })?.micros,
    ).toBe(28_000n);
  });

  it("tells an account with a key from one with a plan", () => {
    const provider = (type: string) => [
      {
        instanceId: ProviderInstanceId.make("a"),
        auth: { status: "authenticated" as const, type },
      },
    ];
    expect(providerBilling(provider("apiKey"), "a")).toBe("paid");
    expect(providerBilling(provider("amazonBedrock"), "a")).toBe("paid");
    expect(providerBilling(provider("max"), "a")).toBe("plan");
    // Claude pointed at an address of the person's own: nothing says what that server charges.
    expect(providerBilling(provider("customEndpoint"), "a")).toBe("unsure");
    // Pi and OpenCode sign in to many accounts at once: only the use itself says which one paid.
    expect(providerBilling(provider("opencode"), "a")).toBe("unsure");
    expect(accountBilling("key", providerBilling(provider("opencode"), "a"))).toBe("paid");
    expect(accountBilling("plan", providerBilling(provider("pi"), "a"))).toBe("plan");
    expect(providerBilling([], "a")).toBe("unsure");
  });

  it("converts minor units and formats currency with pure integer arithmetic", () => {
    expect(microsToMinorUnits(minorUnitsToMicros(1999))).toBe(1999);
    expect(microsToMinorUnits(0n)).toBe(0);
    expect(microsToMinorUnits(1n)).toBe(1);
    expect(formatMinorUnits(0, "EUR", "pt-PT")).toBe("0,00 €");
    expect(formatMinorUnits(1, "USD", "pt-PT")).toBe("0,01 USD");
    expect(formatMinorUnits(1999, "USD", "en-US")).toBe("$19.99");
    expect(formatMinorUnits(123456, "EUR", "en-US")).toBe("€1,234.56");
  });

  it("prefers jocaFastModel when set and enabled, otherwise falls back", () => {
    const fast = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5-mini" };
    const withFast = {
      ...DEFAULT_SERVER_SETTINGS,
      jocaPerson: {
        jocaFastModel: {
          value: JSON.stringify(fast),
          revision: 1,
          updatedAt: "2026-12-23T00:00:00.000Z",
        },
      },
    };
    expect(resolveJocaFastModelSelection(withFast)).toEqual(fast);
    const own = { instanceId: ProviderInstanceId.make("codex"), model: "picked-for-dictation" };
    expect(resolveJocaCleanupModelSelection(withFast)).toEqual(fast);
    expect(
      resolveJocaCleanupModelSelection({ ...withFast, speechPostProcessingModelSelection: own }),
    ).toEqual(own);
    expect(resolveJocaFastModelSelection(DEFAULT_SERVER_SETTINGS)).toEqual(
      DEFAULT_SERVER_SETTINGS.textGenerationModelSelection,
    );
  });

  it("writes titles, branches and commits with the model for small tasks, unless one was picked", () => {
    const fast = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5-mini" };
    const picked = { instanceId: ProviderInstanceId.make("codex"), model: "picked-for-text" };
    const withFast = {
      ...DEFAULT_SERVER_SETTINGS,
      jocaPerson: {
        jocaFastModel: {
          value: JSON.stringify(fast),
          revision: 1,
          updatedAt: "2026-12-23T00:00:00.000Z",
        },
      },
    };
    expect(resolveJocaTextModelSelection(withFast)).toEqual(fast);
    expect(resolveJocaWriterModelSelection(withFast, undefined, null)).toEqual(fast);
    const chosen = { ...withFast, textGenerationModelSelection: picked };
    expect(resolveJocaTextModelSelection(chosen)).toEqual(picked);
    expect(resolveJocaWriterModelSelection(chosen, undefined, null)).toEqual(picked);
  });
});
