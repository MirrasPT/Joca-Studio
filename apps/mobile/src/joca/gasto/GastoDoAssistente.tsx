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
import { useGT } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ListSection } from "../../components/ui/ListSection";
import { useJocaSpendSummary } from "./rpc";
import { jocaDaApp } from "../i18n/daApp";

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
      : (jocaDaApp(JOCA_SPEND_FEATURE_EN[feature as JocaSpendFeature]) ?? feature);
  };
}

type GT = ReturnType<typeof useGT>;

/** Never says "plan" of an account that may be paid by use. */
export const planTitle = (plan: JocaPlanUsageTotals, gt: GT): string =>
  plan.records > 0 && plan.unsureRecords === plan.records
    ? gt`Plan or paid by use: not known`
    : gt`From your plan`;

const usesText = (records: number, gt: GT): string =>
  records === 1 ? gt`1 use` : gt`${formatSpendTokens(records)} uses`;

export function planText(plan: JocaPlanUsageTotals, gt: GT): string {
  if (plan.records === 0) return gt`No usage recorded in this period`;
  const tokens = plan.inputTokens + plan.outputTokens;
  const parts = [usesText(plan.records, gt)];
  if (tokens > 0) parts.push(gt`${formatSpendTokens(tokens)} tokens`);
  if (plan.images > 0) parts.push(gt`${formatSpendTokens(plan.images)} images`);
  if (plan.unknownTokenRecords > 0) {
    parts.push(gt`${formatSpendTokens(plan.unknownTokenRecords)} without token count`);
  }
  if (plan.unsureRecords > 0 && plan.unsureRecords < plan.records) {
    parts.push(
      gt`${formatSpendTokens(plan.unsureRecords)} from an account that may be paid by use`,
    );
  }
  return parts.join(" · ");
}

export function paidText(paid: JocaPaidUsageTotals, gt: GT): string {
  if (paid.records === 0) return gt`No usage recorded in this period`;
  const parts = paid.byCurrency.map((item) => formatSpendAmount(item.minorUnits, item.currency));
  if (paid.estimatedCostRecords > 0) {
    parts.push(gt`${formatSpendTokens(paid.estimatedCostRecords)} with estimated cost`);
  }
  if (paid.unknownCostRecords > 0) {
    parts.push(gt`${formatSpendTokens(paid.unknownCostRecords)} with unknown cost`);
  }
  return parts.join(" · ") || gt`Cost unknown`;
}

export function freeText(free: JocaFreeUsageTotals, gt: GT): string {
  if (free.records === 0) return gt`No usage recorded in this period`;
  const parts = [usesText(free.records, gt)];
  if (free.durationMs > 0) parts.push(formatSpendDuration(free.durationMs));
  return parts.join(" · ");
}

const bucketParts = ({ plan, paid, free }: JocaSpendBucket, gt: GT): ReadonlyArray<string> => [
  ...(plan.records > 0 ? [`${planTitle(plan, gt)}: ${planText(plan, gt)}`] : []),
  ...(paid.records > 0 ? [`${gt`Paid separately`}: ${paidText(paid, gt)}`] : []),
  ...(free.records > 0 ? [`${gt`Costs nothing`}: ${freeText(free, gt)}`] : []),
];

export const formatBucketSummaryText = (bucket: JocaSpendBucket, gt: GT): string =>
  bucketParts(bucket, gt).join("\n");

/** Why the brake stopped a routine, written here from its numbers so it follows the app's language. */
export function suspensionText(item: JocaRoutineSuspension, gt: GT): string {
  const amount = (value: number) =>
    item.currency === null ? formatSpendTokens(value) : formatSpendAmount(value, item.currency);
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

function InfoRow({ title, detail }: { readonly title: string; readonly detail: string }) {
  return (
    <View className="gap-1 px-4 py-3">
      <Text textRole="body" className="text-foreground">
        {title}
      </Text>
      <Text textRole="footnote" className="text-foreground-muted">
        {detail}
      </Text>
    </View>
  );
}

/** Single-assistant spend breakdown, exported for the mobile assistant screen. */
export function GastoDoAssistente({
  environmentId,
  assistantId,
}: {
  readonly environmentId: EnvironmentId;
  readonly assistantId: AssistantId;
}) {
  const gt = useGT();
  const [period, setPeriod] = useState<"day" | "month">("day");
  const { summary, loading, error, reload } = useJocaSpendSummary({
    environmentId,
    period,
    groupBy: "feature",
    assistantId,
  });

  const featureName = useFeatureLabel();
  return (
    <ListSection
      title={gt`Assistant spend`}
      footer={gt`Plan usage is shown as activity and tokens, never money. Free local work and unknown paid costs stay separate.`}
    >
      <View className="flex-row flex-wrap gap-2 px-4 py-3">
        <Button
          tone={period === "day" ? "primary" : "secondary"}
          label={gt`Last 14 days`}
          onPress={() => setPeriod("day")}
        />
        <Button
          tone={period === "month" ? "primary" : "secondary"}
          label={gt`Last 6 months`}
          onPress={() => setPeriod("month")}
        />
        <Button tone="secondary" label={gt`Refresh`} loading={loading} onPress={reload} />
      </View>
      {error ? (
        <InfoRow title={gt`Could not load spend summary`} detail={error} />
      ) : summary === null ? (
        <InfoRow title={gt`Loading spend…`} detail="" />
      ) : summary.plan.records === 0 && summary.paid.records === 0 && summary.free.records === 0 ? (
        <InfoRow title={gt`No usage recorded in this period`} detail="" />
      ) : (
        <>
          <InfoRow title={planTitle(summary.plan, gt)} detail={planText(summary.plan, gt)} />
          <InfoRow title={gt`Paid separately`} detail={paidText(summary.paid, gt)} />
          <InfoRow title={gt`Costs nothing`} detail={freeText(summary.free, gt)} />
          {summary.buckets.map((bucket) => (
            <InfoRow
              key={bucket.key}
              title={featureName(bucket.key)}
              detail={formatBucketSummaryText(bucket, gt)}
            />
          ))}
        </>
      )}
    </ListSection>
  );
}
