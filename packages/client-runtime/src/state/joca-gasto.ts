import {
  type EnvironmentId,
  type JocaBudgetSetInput,
  type JocaMonthlyBudgetState,
  type JocaSpendFeature,
  type JocaSpendSummaryInput,
  WS_METHODS,
} from "@t3tools/contracts";
import { formatMinorUnits } from "@t3tools/shared/jocaGasto";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import type { Atom, AtomRegistry } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import { createEnvironmentRpcCommand } from "./runtime.ts";

const deviceLocale = () => Intl.DateTimeFormat().resolvedOptions().locale;

const MAX_MINOR_UNITS = 100_000_000;

/**
 * Parses a decimal currency string (e.g. "12.50", "12,5", "0") into exact integer minor units
 * using string arithmetic only — never floating-point multiplication.
 */
export function parseMajorToMinorUnits(raw: string): number | null {
  const cleaned = raw.trim().replace(/\s+/g, "");
  if (cleaned.length === 0) return null;
  const match = /^(\d+)(?:[.,](\d{0,2}))?$/.exec(cleaned);
  if (match === null) return null;
  const majorPart = match[1]!;
  const fracPart = (match[2] ?? "").padEnd(2, "0");
  if (majorPart.length > 9) return null;
  const minor = Number(majorPart) * 100 + Number(fracPart);
  if (!Number.isSafeInteger(minor) || minor < 0 || minor > MAX_MINOR_UNITS) return null;
  return minor;
}

/** Formats integer minor units back to a decimal input string without floats. */
export function formatMinorToMajorInput(minorUnits: number, locale = deviceLocale()): string {
  const safe = Math.max(0, Math.trunc(minorUnits));
  const major = Math.trunc(safe / 100);
  const cents = String(safe % 100).padStart(2, "0");
  const sep = locale.toLowerCase().startsWith("pt") ? "," : ".";
  return `${major}${sep}${cents}`;
}

export function formatSpendAmount(
  minorUnits: number,
  currency: string,
  locale = deviceLocale(),
): string {
  return formatMinorUnits(minorUnits, currency, locale);
}

export function formatSpendTokens(tokens: number, locale = deviceLocale()): string {
  return new Intl.NumberFormat(locale.toLowerCase().startsWith("pt") ? "pt-PT" : locale, {
    maximumFractionDigits: 0,
  }).format(Math.max(0, Math.trunc(tokens)));
}

/** The day something happened, where the summary counts its days. */
export const formatSpendDay = (iso: string, timeZone: string, locale = deviceLocale()): string =>
  new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone }).format(Date.parse(iso));

export function formatSpendDuration(durationMs: number): string {
  const totalSeconds = Math.max(0, Math.round(durationMs / 1000));
  if (totalSeconds < 60) return `${totalSeconds} s`;
  const minutes = Math.trunc(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return seconds === 0 ? `${minutes} min` : `${minutes} min ${seconds} s`;
}

/** What the cap cannot count this month, or null: other currencies, and how many costs nobody knows. */
export function outsideTheCap(
  budget: JocaMonthlyBudgetState,
  locale = deviceLocale(),
): { readonly amounts: ReadonlyArray<string>; readonly unknown: number } | null {
  const unknown = budget.currentMonthUnknownCostRecords;
  const amounts = budget.currentMonthOtherCurrencies.map((item) =>
    formatMinorUnits(item.minorUnits, item.currency, locale),
  );
  return unknown === 0 && amounts.length === 0 ? null : { amounts, unknown };
}

export function localTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

const formatDayInZone = (instant: DateTime.Utc, timeZone: string): string => {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(DateTime.toDateUtc(instant));
    const y = parts.find((p) => p.type === "year")?.value ?? "1970";
    const m = parts.find((p) => p.type === "month")?.value ?? "01";
    const d = parts.find((p) => p.type === "day")?.value ?? "01";
    return `${y}-${m}-${d}`;
  } catch {
    return DateTime.formatIsoDateUtc(instant);
  }
};

export function spendDateRange(
  period: "day" | "month",
  now: DateTime.Utc = DateTime.nowUnsafe(),
  timeZone: string = localTimeZone(),
): { readonly from: string; readonly to: string } {
  const to = formatDayInZone(now, timeZone);
  const base = DateTime.makeUnsafe(`${to}T00:00:00.000Z`);
  if (period === "day") {
    return {
      from: DateTime.formatIsoDateUtc(DateTime.subtractDuration(base, Duration.days(13))),
      to,
    };
  }
  const [yearStr, monthStr] = to.split("-");
  let year = Number(yearStr);
  let month = Number(monthStr) - 5;
  while (month <= 0) {
    month += 12;
    year -= 1;
  }
  return {
    from: `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-01`,
    to,
  };
}

export const JOCA_SPEND_FEATURE_EN: Readonly<Record<JocaSpendFeature, string>> = {
  assistant: "Assistant",
  routine: "Routine",
  bot: "Bot",
  chat: "Chat",
  cleanup: "Text cleanup",
  translator: "Request translator",
  screen: "Screen recording",
  decision: "Routine check",
  speech: "Voice",
  live: "Live voice",
  texts: "Titles, commits and pull requests",
  memory: "Memory review",
  themes: "Themes",
  other: "Other",
};

export function createJocaSpendCommands<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  const summary = createEnvironmentRpcCommand(runtime, {
    label: "joca:spend-summary",
    tag: WS_METHODS.jocaSpendSummary,
  });
  const budgetSet = createEnvironmentRpcCommand(runtime, {
    label: "joca:budget-set",
    tag: WS_METHODS.jocaBudgetSet,
  });

  return {
    summary,
    budgetSet,
    readSummary: (
      registry: AtomRegistry.AtomRegistry,
      environmentId: EnvironmentId,
      input: JocaSpendSummaryInput,
    ) =>
      Effect.runPromise(
        summary.run(registry, { environmentId, input }).pipe(Effect.timeout("15 seconds")),
      ),
    saveBudget: (
      registry: AtomRegistry.AtomRegistry,
      environmentId: EnvironmentId,
      input: JocaBudgetSetInput,
    ) =>
      Effect.runPromise(
        budgetSet.run(registry, { environmentId, input }).pipe(Effect.timeout("15 seconds")),
      ),
  };
}
