import {
  jocaPersonSettings,
  type JocaSpendBilling,
  type JocaSpendUnits,
  type ModelSelection,
  type ProjectId,
  type ServerProvider,
  type ServerSettings,
  type TurnTokenUsage,
} from "@t3tools/contracts";

import {
  isModelSelectionProviderEnabled,
  isTextGenerationModelChosen,
  resolveSourceControlWriterModelSelection,
  resolveSpeechPostProcessingModelSelection,
  resolveTextGenerationModelSelection,
} from "./serverSettings.ts";

/**
 * One major unit (e.g. 1 USD) equals 1,000,000 micro-units; one minor unit (1 cent) equals 10,000.
 * Keeping every rate and calculation in integers avoids IEEE-754 rounding drift.
 */
const MICROS_PER_MINOR_UNIT = 10_000n;
const TOKENS_PER_MILLION = 1_000_000n;

export interface JocaThirdPartyRate {
  readonly provider: string;
  readonly model: string;
  readonly currency: "USD";
  /** Integer micro-USD per 1,000,000 input tokens ($0.10/1M = 100_000). */
  readonly inputMicrosPerMillion: bigint;
  /** Integer micro-USD per 1,000,000 output tokens ($0.40/1M = 400_000). */
  readonly outputMicrosPerMillion: bigint;
  readonly cachedInputMicrosPerMillion?: bigint;
  readonly audioInputMicrosPerMillion?: bigint;
  /** ISO date when the official pricing page was checked. */
  readonly verifiedAt: string;
  /** Official provider pricing page. No entry exists without a verified source. */
  readonly sourceUrl: string;
}

/**
 * Third-party API prices read directly from each provider's official documentation.
 * Models absent from this table stay "unknown" (never zero and never invented).
 */
export const JOCA_THIRD_PARTY_PRICING: ReadonlyArray<JocaThirdPartyRate> = [
  {
    provider: "gemini",
    model: "gemini-2.5-flash-lite",
    currency: "USD",
    inputMicrosPerMillion: 100_000n,
    outputMicrosPerMillion: 400_000n,
    cachedInputMicrosPerMillion: 10_000n,
    audioInputMicrosPerMillion: 300_000n,
    verifiedAt: "2026-12-23",
    sourceUrl: "https://aistudio.google.com/docs/pricing",
  },
  {
    provider: "gemini",
    model: "gemini-3.5-flash-lite",
    currency: "USD",
    inputMicrosPerMillion: 300_000n,
    outputMicrosPerMillion: 2_500_000n,
    cachedInputMicrosPerMillion: 30_000n,
    verifiedAt: "2026-12-23",
    sourceUrl: "https://aistudio.google.com/docs/pricing",
  },
  {
    provider: "openai",
    model: "gpt-6-luna",
    currency: "USD",
    inputMicrosPerMillion: 100_000n,
    outputMicrosPerMillion: 500_000n,
    cachedInputMicrosPerMillion: 10_000n,
    verifiedAt: "2026-12-23",
    sourceUrl: "https://developers.openai.com/api/docs/models/gpt-6-luna",
  },
  {
    provider: "openai",
    model: "gpt-4o-mini",
    currency: "USD",
    inputMicrosPerMillion: 150_000n,
    outputMicrosPerMillion: 600_000n,
    cachedInputMicrosPerMillion: 75_000n,
    verifiedAt: "2026-12-23",
    sourceUrl: "https://developers.openai.com/api/docs/models/gpt-4o-mini",
  },
  // The standard rate; jev-1.16.0 costs half until the end of 2026. The alias runs the newest of these.
  ...["jev-latest", "jev-1.16.0", "jev-1.14.0", "jev-1.13.0"].map((model) => ({
    provider: "jev",
    model,
    currency: "USD" as const,
    inputMicrosPerMillion: 42_000n,
    outputMicrosPerMillion: 0n,
    verifiedAt: "2026-12-23",
    sourceUrl: "https://docs.typesafe.ai/models",
  })),
];

const ELEVENLABS_PRICES = "https://elevenlabs.io/pricing/api";
const XAI_PRICES = "https://docs.x.ai/developers/pricing.md";

export interface JocaVoiceRate {
  readonly provider: string;
  readonly model: string;
  /** Integer micro-USD per hour of audio transcribed. */
  readonly microsPerHour?: bigint;
  /** Integer micro-USD per 1,000,000 characters read aloud. */
  readonly microsPerMillionCharacters?: bigint;
  readonly verifiedAt: string;
  readonly sourceUrl: string;
  /** What the page says. */
  readonly quote: string;
}

/** Cloud voice, priced only from each provider's own page. OpenRouter reports its cost instead. */
const JOCA_VOICE_PRICING: ReadonlyArray<JocaVoiceRate> = [
  {
    provider: "openai",
    model: "gpt-transcribe",
    microsPerHour: 270_000n,
    verifiedAt: "2026-12-23",
    sourceUrl: "https://developers.openai.com/api/docs/models/gpt-transcribe",
    quote: "Transcription audio duration Per minute Price $0.0045",
  },
  {
    provider: "xai",
    model: "grok-voice-transcribe-2.0",
    microsPerHour: 100_000n,
    verifiedAt: "2026-12-23",
    sourceUrl: XAI_PRICES,
    quote: "Speech to Text | $0.10 / hr (REST), $0.20 / hr (Streaming)",
  },
  {
    provider: "xai",
    model: "grok-tts",
    microsPerMillionCharacters: 15_000_000n,
    verifiedAt: "2026-12-23",
    sourceUrl: XAI_PRICES,
    quote: "Text to Speech | $15.00 / 1M chars",
  },
  {
    provider: "elevenlabs",
    model: "scribe_v3",
    microsPerHour: 200_000n,
    verifiedAt: "2026-12-23",
    sourceUrl: ELEVENLABS_PRICES,
    quote: "Scribe v3, Scribe v2 Price per hour $0.20",
  },
  {
    // The person's own words cost extra.
    provider: "elevenlabs",
    model: "scribe_v3+keyterms",
    microsPerHour: 250_000n,
    verifiedAt: "2026-12-23",
    sourceUrl: ELEVENLABS_PRICES,
    quote: "Price per hour Keyterm prompting (per hour) … $0.20 $0.050",
  },
  {
    provider: "elevenlabs",
    model: "eleven_multilingual_v2",
    microsPerMillionCharacters: 80_000_000n,
    verifiedAt: "2026-12-23",
    sourceUrl: ELEVENLABS_PRICES,
    quote: "v2 Multilingual Text to Speech $0.08 Price per 1K characters",
  },
  {
    provider: "elevenlabs",
    model: "eleven_v3",
    microsPerMillionCharacters: 80_000_000n,
    verifiedAt: "2026-12-23",
    sourceUrl: ELEVENLABS_PRICES,
    quote: "v3 Text to Speech $0.08 Price per 1K characters",
  },
  ...["eleven_flash_v2_5", "eleven_turbo_v2_5"].map((model) => ({
    provider: "elevenlabs",
    model,
    microsPerMillionCharacters: 40_000_000n,
    verifiedAt: "2026-12-23",
    sourceUrl: ELEVENLABS_PRICES,
    quote: "Flash / Turbo Text to Speech $0.04 Price per 1K characters",
  })),
];

const VOICE_INDEX = new Map(
  JOCA_VOICE_PRICING.map((entry) => [`${entry.provider}:${entry.model}`, entry]),
);
const HOUR_MS = 3_600_000n;

const divideUp = (numerator: bigint, denominator: bigint) =>
  numerator === 0n ? 0n : (numerator + denominator - 1n) / denominator;

function voiceCost(provider: string, model: string, units: JocaSpendUnits) {
  const rate = VOICE_INDEX.get(`${provider.trim().toLowerCase()}:${model.trim().toLowerCase()}`);
  const micros =
    rate?.microsPerHour !== undefined && units.durationMs !== undefined
      ? divideUp(rate.microsPerHour * BigInt(units.durationMs), HOUR_MS)
      : rate?.microsPerMillionCharacters !== undefined && units.characters !== undefined
        ? divideUp(rate.microsPerMillionCharacters * BigInt(units.characters), 1_000_000n)
        : null;
  return micros === null
    ? null
    : { currency: "USD" as const, micros, minorUnits: microsToMinorUnits(micros) };
}

const RATE_INDEX = new Map<string, JocaThirdPartyRate>(
  JOCA_THIRD_PARTY_PRICING.map((entry) => [
    `${entry.provider.toLowerCase()}:${entry.model.toLowerCase()}`,
    entry,
  ]),
);

export function lookupThirdPartyRate(provider: string, model: string): JocaThirdPartyRate | null {
  return RATE_INDEX.get(`${provider.trim().toLowerCase()}:${model.trim().toLowerCase()}`) ?? null;
}

/** Exact integer division with ceiling for positive remainders; multiples of 10,000 stay exact. */
export function microsToMinorUnits(micros: bigint): number {
  if (micros <= 0n) return 0;
  return Number((micros + MICROS_PER_MINOR_UNIT - 1n) / MICROS_PER_MINOR_UNIT);
}

/** What is left, rounded down so that spent and left never add up to more than the cap. */
export function wholeMinorUnits(micros: bigint): number {
  return micros <= 0n ? 0 : Number(micros / MICROS_PER_MINOR_UNIT);
}

export function minorUnitsToMicros(minorUnits: number): bigint {
  return BigInt(Math.trunc(minorUnits)) * MICROS_PER_MINOR_UNIT;
}

/**
 * Computes exact integer micro-units from a verified pricing table entry and what was measured:
 * tokens, audio length or characters. Returns `null` without a verified rate or a measure for it.
 */
export function calculateThirdPartyCost(
  provider: string,
  model: string,
  units: JocaSpendUnits,
): { readonly currency: "USD"; readonly micros: bigint; readonly minorUnits: number } | null {
  const rate = lookupThirdPartyRate(provider, model);
  if (rate === null) return voiceCost(provider, model, units);
  const hasTokens =
    units.inputTokens !== undefined ||
    units.outputTokens !== undefined ||
    units.cachedInputTokens !== undefined ||
    units.audioInputTokens !== undefined;
  if (!hasTokens) return null;

  const cached = BigInt(units.cachedInputTokens ?? 0);
  const audio = BigInt(units.audioInputTokens ?? 0);
  const all = BigInt(units.inputTokens ?? 0);
  // Cached and audio tokens are part of the input, each at its own rate.
  const input = all > cached + audio ? all - cached - audio : 0n;
  const output = BigInt(units.outputTokens ?? 0);
  const cachedRate = rate.cachedInputMicrosPerMillion ?? rate.inputMicrosPerMillion;
  const audioRate = rate.audioInputMicrosPerMillion ?? rate.inputMicrosPerMillion;

  const numerator =
    input * rate.inputMicrosPerMillion +
    output * rate.outputMicrosPerMillion +
    cached * cachedRate +
    audio * audioRate;
  const micros = divideUp(numerator, TOKENS_PER_MILLION);

  return {
    currency: rate.currency,
    micros,
    minorUnits: microsToMinorUnits(micros),
  };
}

/** Formats integer minor units (cents) without floating-point arithmetic. */
export function formatMinorUnits(minorUnits: number, currency: string, locale = "pt-PT"): string {
  const safe = Math.trunc(minorUnits);
  const negative = safe < 0;
  const abs = Math.abs(safe);
  const major = Math.trunc(abs / 100);
  const cents = String(abs % 100).padStart(2, "0");
  const normalizedCurrency = currency.trim().toUpperCase();
  const isPortuguese = locale.toLowerCase().startsWith("pt");
  const majorFormatted = new Intl.NumberFormat(isPortuguese ? "pt-PT" : locale, {
    maximumFractionDigits: 0,
  }).format(major);
  const sep = isPortuguese ? "," : ".";
  const sign = negative ? "-" : "";
  if (normalizedCurrency === "EUR") {
    return isPortuguese
      ? `${sign}${majorFormatted}${sep}${cents} €`
      : `${sign}€${majorFormatted}${sep}${cents}`;
  }
  if (normalizedCurrency === "USD") {
    return isPortuguese
      ? `${sign}${majorFormatted}${sep}${cents} USD`
      : `${sign}$${majorFormatted}${sep}${cents}`;
  }
  return `${sign}${majorFormatted}${sep}${cents} ${normalizedCurrency}`;
}

const KEY_AUTH_TYPES: ReadonlySet<string> = new Set([
  "apiKey",
  "api-key",
  "api_key",
  "gemini-api-key",
  "agent-platform",
  // The model runs in the person's own cloud account, which charges by use.
  "bedrock",
  "amazonBedrock",
  "cloudProvider",
]);

/**
 * Sign-ins that do not say what pays: they reach many model providers, each with its own account,
 * or a server of the person's own.
 */
const UNTOLD_TYPES: ReadonlySet<string> = new Set(["pi", "opencode", "customEndpoint"]);

/**
 * What an account pays with: a key is charged by use, a subscription is a plan. When the sign-in
 * does not settle it, `unsure`, which never counts as money.
 */
export function providerBilling(
  providers: ReadonlyArray<Pick<ServerProvider, "instanceId" | "auth">>,
  instanceId: string | undefined,
): Exclude<JocaSpendBilling, "free"> {
  const type = providers.find((provider) => provider.instanceId === instanceId)?.auth.type;
  if (type === undefined || UNTOLD_TYPES.has(type)) return "unsure";
  return KEY_AUTH_TYPES.has(type) ? "paid" : "plan";
}

const ACCOUNT_BILLING = { plan: "plan", key: "paid", local: "free" } as const;

/** What the provider says of the account behind this one use wins over its general sign-in. */
export const accountBilling = (
  account: TurnTokenUsage["account"],
  otherwise: JocaSpendBilling,
): JocaSpendBilling => (account === undefined ? otherwise : ACCOUNT_BILLING[account]);

/** The model picked for cleaning dictation wins; the fast model only stands in when there is none. */
export function resolveJocaCleanupModelSelection(
  settings: ServerSettings,
  providers?: ReadonlyArray<ServerProvider>,
): ModelSelection {
  const own = resolveSpeechPostProcessingModelSelection(settings, providers);
  return own === settings.speechPostProcessingModelSelection
    ? own
    : resolveJocaFastModelSelection(settings, providers);
}

/** The person's model for small tasks, when this machine can use it. */
function usableFastModel(
  settings: ServerSettings,
  providers: ReadonlyArray<ServerProvider> | undefined,
): ModelSelection | null {
  const fast = jocaPersonSettings(settings.jocaPerson).jocaFastModel;
  if (fast !== null && isModelSelectionProviderEnabled(settings, fast)) {
    const provider = providers?.find((candidate) => candidate.instanceId === fast.instanceId);
    if (
      providers === undefined ||
      (provider !== undefined &&
        provider.enabled &&
        provider.status !== "error" &&
        provider.auth.status !== "unauthenticated" &&
        provider.supportsTextGeneration !== false)
    ) {
      return fast;
    }
  }
  return null;
}

/**
 * Resolves the user's fast/cheap model for small tasks, falling back to this machine's speech
 * cleanup / text generation model when unset or unavailable on this host.
 */
export function resolveJocaFastModelSelection(
  settings: ServerSettings,
  providers?: ReadonlyArray<ServerProvider>,
): ModelSelection {
  return (
    usableFastModel(settings, providers) ??
    resolveSpeechPostProcessingModelSelection(settings, providers)
  );
}

/** For chat titles: a model picked for generated text wins over the one for small tasks. */
export function resolveJocaTextModelSelection(
  settings: ServerSettings,
  providers?: ReadonlyArray<ServerProvider>,
): ModelSelection {
  return (
    (isTextGenerationModelChosen(settings) ? null : usableFastModel(settings, providers)) ??
    resolveTextGenerationModelSelection(settings, providers)
  );
}

/** The same for branch names, commits and pull requests, which may have a model of their own. */
export function resolveJocaWriterModelSelection(
  settings: ServerSettings,
  providers: ReadonlyArray<ServerProvider> | undefined,
  projectId: ProjectId | null,
): ModelSelection {
  return resolveSourceControlWriterModelSelection(
    {
      ...settings,
      textGenerationModelSelection: resolveJocaTextModelSelection(settings, providers),
    },
    providers,
    projectId,
  );
}
