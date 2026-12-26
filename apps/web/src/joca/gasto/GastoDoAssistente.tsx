import {
  formatSpendAmount,
  formatSpendDuration,
  formatSpendTokens,
  JOCA_SPEND_FEATURE_EN,
} from "@t3tools/client-runtime/state/joca-gasto";
import type {
  AssistantId,
  EnvironmentId,
  JocaFreeUsageTotals,
  JocaPaidUsageTotals,
  JocaPlanUsageTotals,
  JocaRoutineSuspension,
  JocaSpendBucket,
  JocaSpendFeature,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { Fragment, type ReactNode, useState } from "react";

import { SettingsRow, SettingsSection } from "../../components/settings/settingsLayout";
import { Button } from "../../components/ui/button";
import { useJocaSpendSummary } from "./rpc";

/** The app's language, which may not be the browser's. */
export const locale = () => document.documentElement.lang || navigator.language;

export function useFeatureLabel() {
  const gt = useGT();
  return (feature: string) => {
    const labels: Record<JocaSpendFeature, string> = {
      assistant: gt`Assistant`,
      routine: gt`Routine`,
      bot: gt`Bot`,
      chat: gt`Chat`,
      cleanup: gt`Text cleanup`,
      translator: gt`Request translator`,
      screen: gt`Screen recording`,
      decision: gt`Routine check`,
      speech: gt`Voice`,
      live: gt`Live voice`,
      texts: gt`Titles, commits and pull requests`,
      memory: gt`Memory review`,
      themes: gt`Themes`,
      other: gt`Other`,
    };
    return feature in labels
      ? labels[feature as JocaSpendFeature]
      : (JOCA_SPEND_FEATURE_EN[feature as JocaSpendFeature] ?? feature);
  };
}

type GT = ReturnType<typeof useGT>;

/** Each piece gets its own element: the translation layer joins sibling texts and reads them as one. */
export const inline = (parts: ReadonlyArray<string>): ReactNode =>
  parts.map((part, index) => (
    <Fragment key={part}>
      {index === 0 ? null : " · "}
      <span>{part}</span>
    </Fragment>
  ));

/** Never says "plan" of an account that may be paid by use. */
export const planTitle = (plan: JocaPlanUsageTotals, gt: GT): string =>
  plan.records > 0 && plan.unsureRecords === plan.records
    ? gt`Plan or paid by use: not known`
    : gt`From your plan`;

const usesText = (records: number, gt: GT): string =>
  records === 1 ? gt`1 use` : gt`${formatSpendTokens(records, locale())} uses`;

export function planText(plan: JocaPlanUsageTotals, gt: GT): ReactNode {
  if (plan.records === 0) return gt`No usage recorded in this period`;
  const tokens = plan.inputTokens + plan.outputTokens;
  const parts = [usesText(plan.records, gt)];
  if (tokens > 0) parts.push(gt`${formatSpendTokens(tokens, locale())} tokens`);
  if (plan.images > 0) parts.push(gt`${formatSpendTokens(plan.images, locale())} images`);
  if (plan.unknownTokenRecords > 0) {
    parts.push(gt`${formatSpendTokens(plan.unknownTokenRecords, locale())} without token count`);
  }
  if (plan.unsureRecords > 0 && plan.unsureRecords < plan.records) {
    parts.push(
      gt`${formatSpendTokens(plan.unsureRecords, locale())} from an account that may be paid by use`,
    );
  }
  return inline(parts);
}

export function paidText(paid: JocaPaidUsageTotals, gt: GT): ReactNode {
  if (paid.records === 0) return gt`No usage recorded in this period`;
  const parts = paid.byCurrency.map((item) =>
    formatSpendAmount(item.minorUnits, item.currency, locale()),
  );
  if (paid.estimatedCostRecords > 0) {
    parts.push(gt`${formatSpendTokens(paid.estimatedCostRecords, locale())} with estimated cost`);
  }
  if (paid.unknownCostRecords > 0) {
    parts.push(gt`${formatSpendTokens(paid.unknownCostRecords, locale())} with unknown cost`);
  }
  return parts.length === 0 ? gt`Cost unknown` : inline(parts);
}

export function freeText(free: JocaFreeUsageTotals, gt: GT): ReactNode {
  if (free.records === 0) return gt`No usage recorded in this period`;
  const parts = [usesText(free.records, gt)];
  if (free.durationMs > 0) parts.push(formatSpendDuration(free.durationMs));
  return inline(parts);
}

export function SpendBucketMeta({ bucket }: { readonly bucket: JocaSpendBucket }) {
  const gt = useGT();
  const { plan, paid, free } = bucket;
  return (
    <>
      {plan.records > 0 ? (
        <span className="block">
          <span>{planTitle(plan, gt)}</span>: {planText(plan, gt)}
        </span>
      ) : null}
      {paid.records > 0 ? (
        <span className="block">
          <span>{gt`Paid separately`}</span>: {paidText(paid, gt)}
        </span>
      ) : null}
      {free.records > 0 ? (
        <span className="block">
          <span>{gt`Costs nothing`}</span>: {freeText(free, gt)}
        </span>
      ) : null}
    </>
  );
}

/** Why the brake stopped a routine, written here from its numbers so it follows the app's language. */
export function suspensionText(item: JocaRoutineSuspension, gt: GT): string {
  const loc = locale();
  const amount = (value: number) =>
    item.currency === null
      ? formatSpendTokens(value, loc)
      : formatSpendAmount(value, item.currency, loc);
  const observed = amount(item.observedValue);
  const baseline = amount(item.baselineValue);
  switch (item.reason) {
    case "schedule":
      return gt`It ran ${observed} times in an hour. Its schedule expects ${baseline}.`;
    case "hourly-limit":
      return gt`It ran ${observed} times in an hour. The hourly limit is ${baseline}.`;
    case "daily-limit":
      return gt`It spent ${observed} separately that day. The daily limit is ${baseline}.`;
    case "usual":
      return item.metric === "tokens"
        ? gt`It used ${observed} tokens that day. The usual is ${baseline} a day.`
        : gt`It spent ${observed} separately that day. The usual is ${baseline} a day.`;
  }
}

/**
 * Single-assistant spend breakdown, exported for the assistant detail page to mount directly.
 */
export function GastoDoAssistente({
  environmentId,
  assistantId,
}: {
  readonly environmentId: EnvironmentId;
  readonly assistantId: AssistantId;
}) {
  const gt = useGT();
  const featureLabel = useFeatureLabel();
  const [period, setPeriod] = useState<"day" | "month">("day");
  const { summary, loading, error, reload } = useJocaSpendSummary({
    environmentId,
    period,
    groupBy: "feature",
    assistantId,
  });

  return (
    <SettingsSection
      title={gt`Assistant spend`}
      description={gt`Plan usage is shown as activity and tokens, never money. Free local work and unknown paid costs stay separate.`}
      headerAction={
        <div className="flex items-center gap-1.5">
          <Button
            size="xs"
            variant={period === "day" ? "secondary" : "ghost-muted"}
            onClick={() => setPeriod("day")}
          >
            {gt`Last 14 days`}
          </Button>
          <Button
            size="xs"
            variant={period === "month" ? "secondary" : "ghost-muted"}
            onClick={() => setPeriod("month")}
          >
            {gt`Last 6 months`}
          </Button>
          <Button size="xs" variant="outline" disabled={loading} onClick={reload}>
            {gt`Refresh`}
          </Button>
        </div>
      }
    >
      {error ? (
        <SettingsRow title={gt`Could not load spend summary`} description={error} />
      ) : summary === null ? (
        <SettingsRow title={gt`Loading spend…`} />
      ) : summary.plan.records === 0 && summary.paid.records === 0 && summary.free.records === 0 ? (
        <SettingsRow title={gt`No usage recorded in this period`} />
      ) : (
        <>
          <SettingsRow
            title={planTitle(summary.plan, gt)}
            description={planText(summary.plan, gt)}
          />
          <SettingsRow title={gt`Paid separately`} description={paidText(summary.paid, gt)} />
          <SettingsRow title={gt`Costs nothing`} description={freeText(summary.free, gt)} />
          {summary.buckets.map((bucket) => (
            <SettingsRow
              key={bucket.key}
              title={featureLabel(bucket.key)}
              description={<SpendBucketMeta bucket={bucket} />}
            />
          ))}
        </>
      )}
    </SettingsSection>
  );
}
