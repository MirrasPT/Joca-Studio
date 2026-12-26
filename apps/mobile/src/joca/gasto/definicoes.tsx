import { useAtomValue } from "@effect/atom-react";
import { translatorModels } from "@t3tools/client-runtime/state/joca-compositor";
import {
  formatMinorToMajorInput,
  formatSpendAmount,
  formatSpendDay,
  formatSpendTokens,
  localTimeZone,
  outsideTheCap,
  parseMajorToMinorUnits,
} from "@t3tools/client-runtime/state/joca-gasto";
import type {
  JocaBudgetAction,
  JocaMonthlyBudget,
  JocaPersonSettings,
  JocaSpendGroupBy,
  ModelSelection,
} from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, TextInput, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { ListSection } from "../../components/ui/ListSection";
import { Sheet } from "../../components/ui/Sheet";
import { SheetScrollView } from "../../components/ui/SheetScrollView";
import { useServerConfigs } from "../../state/entities";
import { useAmbienteDoJoca } from "../avisos/rpc";
import { personSync, usePersonSettings } from "../definicoes/pessoa";
import type { JocaSettingsRenderer } from "../definicoes/tipos";
import {
  freeText,
  paidText,
  planText,
  planTitle,
  formatBucketSummaryText,
  suspensionText,
  useFeatureLabel,
} from "./GastoDoAssistente";
import { spendCommands, useJocaSpendSummary } from "./rpc";

interface Choice<T> {
  readonly label: string;
  readonly value: T;
}

function PickerRow<T>({
  id,
  title,
  items,
  current,
  disabled = false,
  onChange,
}: {
  readonly id?: string;
  readonly title: string;
  readonly items: ReadonlyArray<Choice<T>>;
  readonly current: string;
  readonly disabled?: boolean;
  readonly onChange: (value: T) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Pressable
        nativeID={id}
        accessibilityRole="button"
        accessibilityState={{ disabled }}
        disabled={disabled}
        className="min-h-14 flex-row flex-wrap items-center justify-between gap-2 px-4 py-3 active:opacity-70 disabled:opacity-50"
        onPress={() => setOpen(true)}
      >
        <Text textRole="body" className="text-foreground">
          {title}
        </Text>
        <Text textRole="footnote" className="shrink text-foreground-muted">
          {current}
        </Text>
      </Pressable>
      {open ? (
        <Sheet title={title} onClose={() => setOpen(false)}>
          <SheetScrollView>
            {items.map((item) => (
              <ListChoiceRow
                key={item.label}
                label={item.label}
                selected={item.label === current}
                onPress={() => {
                  setOpen(false);
                  onChange(item.value);
                }}
              />
            ))}
          </SheetScrollView>
        </Sheet>
      ) : null}
    </>
  );
}

function InfoRow({ title, detail }: { readonly title: string; readonly detail: string }) {
  return (
    <View className="gap-1 px-4 py-3">
      <Text textRole="body" className="text-foreground">
        {title}
      </Text>
      {detail ? (
        <Text textRole="footnote" className="text-foreground-muted">
          {detail}
        </Text>
      ) : null}
    </View>
  );
}

function GastoDefinicoesMobile() {
  const gt = useGT();
  const environmentId = useAmbienteDoJoca();
  const person = usePersonSettings();
  const configs = useServerConfigs();
  const providers = [...configs.values()].flatMap((config) => config.providers);
  const computer =
    environmentId === null ? undefined : configs.get(environmentId)?.environment.label;
  const canSetBudget = useAtomValue(spendCommands.budgetSet.permissionAtom(environmentId));

  const [period, setPeriod] = useState<"day" | "month">("day");
  const [groupBy, setGroupBy] = useState<JocaSpendGroupBy>("day");
  const { summary, loading, error, reload, saveBudget } = useJocaSpendSummary({
    environmentId,
    period,
    groupBy,
  });

  const [draftAmount, setDraftAmount] = useState<string | null>(null);
  const [savingBudget, setSavingBudget] = useState(false);

  const budget = summary?.budget ?? null;
  const capMinorUnits = budget?.minorUnits ?? null;
  const activeAction: JocaBudgetAction = budget?.action ?? "fallback";
  const cannotSetBudget = !canSetBudget || savingBudget || budget === null;
  const activeAmount =
    draftAmount ?? (capMinorUnits === null ? "" : formatMinorToMajorInput(capMinorUnits));

  const autoLabel = gt`Automatic (fast model)`;
  const models = translatorModels(providers, person.jocaFastModel ?? "fast");
  const fastModelChoices: ReadonlyArray<Choice<ModelSelection | null>> = [
    { label: autoLabel, value: null },
    ...models,
  ];
  const currentFastLabel = models.find((item) => item.current)?.label ?? autoLabel;

  const updatePerson = (patch: Partial<JocaPersonSettings>) => {
    void personSync.change(patch).catch(() => {
      Dialog.alert(gt`Could not save the model for small tasks`);
    });
  };

  const changeBudget = (next: Omit<JocaMonthlyBudget, "currency" | "timeZone"> | null) => {
    if (budget === null) return;
    setSavingBudget(true);
    void saveBudget({
      budget: next === null ? null : { ...next, currency: "USD", timeZone: localTimeZone() },
      baseRevision: budget.revision,
    })
      .then(() => {
        setDraftAmount(null);
        Dialog.alert(next === null ? gt`Monthly cap removed` : gt`Monthly cap saved`);
      })
      .catch(() => {
        Dialog.alert(gt`Could not save monthly cap`);
        // Maybe another device changed it: the next try starts from what is there now.
        reload();
      })
      .finally(() => {
        setSavingBudget(false);
      });
  };

  const handleSaveBudget = () => {
    const minorUnits = parseMajorToMinorUnits(activeAmount);
    if (minorUnits === null) {
      Dialog.alert(gt`Enter a valid amount (e.g. 5,00)`);
      return;
    }
    changeBudget({ minorUnits, action: activeAction });
  };

  const actionChoices: ReadonlyArray<Choice<JocaBudgetAction>> = [
    { value: "fallback", label: gt`Switch to free option and notify` },
    { value: "stop", label: gt`Stop paid extras and notify` },
  ];

  const featureName = useFeatureLabel();

  const bucketTitle = (bucket: {
    readonly key: string;
    readonly label: string;
    readonly deleted?: boolean;
  }) => {
    if (groupBy === "feature") return featureName(bucket.key);
    if (bucket.key === "__none__") return groupBy === "routine" ? gt`No routine` : gt`No assistant`;
    if (!bucket.deleted) return bucket.label;
    // An alarm that already rang is gone from the list too.
    return groupBy === "routine"
      ? gt`${bucket.label} (no longer active)`
      : gt`${bucket.label} (deleted)`;
  };

  const groupChoices: ReadonlyArray<Choice<JocaSpendGroupBy>> = [
    {
      value: period === "day" ? "day" : "month",
      label: period === "day" ? gt`By day` : gt`By month`,
    },
    { value: "assistant", label: gt`By assistant` },
    { value: "routine", label: gt`By routine` },
    { value: "feature", label: gt`By feature` },
    { value: "model", label: gt`By model` },
  ];

  const budgetStatusText =
    budget === null
      ? environmentId === null
        ? gt`Connect a computer to view spend and limits.`
        : error
          ? gt`Could not read the monthly cap`
          : gt`Loading spend…`
      : budget.minorUnits === null || budget.currency === null
        ? gt`No monthly cap set`
        : [
            gt`Spent this month: ${formatSpendAmount(budget.currentMonthSpentMinorUnits, budget.currency)} of ${formatSpendAmount(budget.minorUnits, budget.currency)}`,
            ...(budget.remainingMinorUnits !== null
              ? [gt`Remaining: ${formatSpendAmount(budget.remainingMinorUnits, budget.currency)}`]
              : []),
            ...(budget.reached ? [gt`Monthly cap reached`] : []),
          ].join(" · ");

  const outside = budget === null ? null : outsideTheCap(budget);
  const outsideText =
    outside === null
      ? null
      : [
          ...outside.amounts,
          ...(outside.unknown > 0
            ? [gt`${formatSpendTokens(outside.unknown)} with unknown cost`]
            : []),
        ].join(" · ");

  return (
    <View className="gap-6">
      <ListSection
        title={gt`Model for small tasks`}
        footer={gt`Used for titles, branch names, commit and pull request text, dictation cleanup, request translation, and routine checks, unless you picked another model for that. Heavy work still uses the model you pick.`}
      >
        <PickerRow
          id="gasto-modelo-rapido"
          title={gt`Model for small tasks`}
          items={fastModelChoices}
          current={currentFastLabel}
          onChange={(jocaFastModel) => updatePerson({ jocaFastModel })}
        />
      </ListSection>

      <ListSection
        title={gt`Monthly cap for paid extras`}
        footer={gt`Only applies to services paid by use (never your Claude, Codex, or Gemini plan). Chats on an account you pay by use count towards the cap at an estimated price, but it doesn't stop them.`}
      >
        <View nativeID="gasto-teto-mensal">
          <InfoRow
            title={gt`Monthly limit`}
            detail={[
              budgetStatusText,
              computer === undefined
                ? gt`These services charge in US dollars. The cap counts what this computer spent.`
                : gt`These services charge in US dollars. The cap counts what ${computer} spent.`,
              ...(outsideText === null ? [] : [gt`The cap doesn't count: ${outsideText}`]),
            ].join("\n")}
          />
        </View>
        <View className="gap-3 px-4 py-3">
          <TextInput
            accessibilityLabel={gt`Monthly limit in US dollars`}
            keyboardType="decimal-pad"
            placeholder="5,00"
            editable={!cannotSetBudget}
            value={activeAmount}
            onChangeText={setDraftAmount}
            className="rounded-lg border border-border px-3 py-2 text-foreground"
          />
          <View className="flex-row flex-wrap gap-2">
            <Button
              size="compact"
              tone="primary"
              label={gt`Save cap`}
              loading={savingBudget}
              disabled={cannotSetBudget}
              onPress={handleSaveBudget}
            />
            {capMinorUnits !== null ? (
              <Button
                size="compact"
                tone="secondary"
                label={gt`Remove cap`}
                disabled={cannotSetBudget}
                onPress={() => changeBudget(null)}
              />
            ) : null}
          </View>
        </View>
        <PickerRow
          title={gt`When the cap is reached`}
          items={actionChoices}
          current={
            capMinorUnits === null
              ? gt`Set a cap first.`
              : (actionChoices.find((item) => item.value === activeAction)?.label ?? "")
          }
          disabled={cannotSetBudget || capMinorUnits === null}
          onChange={(action) => {
            if (capMinorUnits !== null) changeBudget({ minorUnits: capMinorUnits, action });
          }}
        />
      </ListSection>

      <ListSection
        title={gt`Where usage went`}
        footer={gt`Plan usage is shown as activity and tokens, never money. Free local work and unknown paid costs stay separate.`}
      >
        <View nativeID="gasto-resumo" className="flex-row flex-wrap gap-2 px-4 py-3">
          <Button
            size="compact"
            tone={period === "day" ? "primary" : "secondary"}
            label={gt`By day`}
            onPress={() => {
              setPeriod("day");
              if (groupBy === "month") setGroupBy("day");
            }}
          />
          <Button
            size="compact"
            tone={period === "month" ? "primary" : "secondary"}
            label={gt`By month`}
            onPress={() => {
              setPeriod("month");
              if (groupBy === "day") setGroupBy("month");
            }}
          />
          <Button
            size="compact"
            tone="secondary"
            label={gt`Refresh`}
            loading={loading}
            disabled={environmentId === null}
            onPress={reload}
          />
        </View>
        <PickerRow
          title={gt`Where usage went`}
          items={groupChoices}
          current={groupChoices.find((item) => item.value === groupBy)?.label ?? ""}
          onChange={setGroupBy}
        />
        {environmentId === null ? (
          <InfoRow title={gt`Connect a computer to view spend and limits.`} detail="" />
        ) : error ? (
          <InfoRow title={gt`Could not load spend summary`} detail={error} />
        ) : summary === null ? (
          <InfoRow title={gt`Loading spend…`} detail="" />
        ) : (
          <>
            <InfoRow title={planTitle(summary.plan, gt)} detail={planText(summary.plan, gt)} />
            <InfoRow title={gt`Paid separately`} detail={paidText(summary.paid, gt)} />
            <InfoRow title={gt`Costs nothing`} detail={freeText(summary.free, gt)} />
            {summary.buckets.length === 0 ? (
              <InfoRow title={gt`No usage recorded in this period`} detail="" />
            ) : (
              summary.buckets.map((bucket) => (
                <InfoRow
                  key={bucket.key}
                  title={bucketTitle(bucket)}
                  detail={formatBucketSummaryText(bucket, gt)}
                />
              ))
            )}
          </>
        )}
      </ListSection>

      <ListSection
        title={gt`Routine spend brake`}
        footer={gt`If a routine uses more than 3 times its usual day, spends 5 dollars in a day on services paid separately, or runs much more often than its schedule (over 60 times an hour when it has none), Joca Studio pauses it, stops what it was doing, and asks whether to turn it back on. If you do, it won't ask again about the same amount.`}
      >
        <View nativeID="gasto-travao-rotinas">
          {summary && summary.suspensions.length > 0 ? (
            summary.suspensions.map((item) => (
              <InfoRow
                key={`${item.routineId}:${item.suspendedAt}`}
                title={`${item.routineName} · ${gt`Paused on ${formatSpendDay(item.suspendedAt, summary.timeZone)}`}`}
                detail={suspensionText(item, gt)}
              />
            ))
          ) : (
            <InfoRow title={gt`No routines have been paused by the spend brake.`} detail="" />
          )}
        </View>
      </ListSection>
    </View>
  );
}

export const renderSection: JocaSettingsRenderer = () => <GastoDefinicoesMobile />;
