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
import { useGT } from "gt-react";
import { useState } from "react";

import {
  SettingResetButton,
  SettingsRow,
  SettingsSection,
} from "../../components/settings/settingsLayout";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { toastManager } from "../../components/ui/toast";
import {
  useEnvironmentProvidersIgnoringCheckedAt,
  usePrimaryEnvironmentId,
} from "../../state/environments";
import { personSync, usePersonSettings } from "../definicoes/pessoa";
import type { JocaSettingsRenderer } from "../definicoes/tipos";
import {
  freeText,
  paidText,
  planText,
  planTitle,
  SpendBucketMeta,
  suspensionText,
  useFeatureLabel,
  inline,
  locale,
} from "./GastoDoAssistente";
import { spendCommands, useJocaSpendSummary } from "./rpc";

function GastoDefinicoes() {
  const gt = useGT();
  const loc = locale();
  const environmentId = usePrimaryEnvironmentId();
  const person = usePersonSettings();
  const providers = [...useEnvironmentProvidersIgnoringCheckedAt().values()].flat();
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
    draftAmount ?? (capMinorUnits === null ? "" : formatMinorToMajorInput(capMinorUnits, loc));

  const autoLabel = gt`Automatic (fast model)`;
  const models = translatorModels(providers, person.jocaFastModel ?? "fast");
  const fastModelChoices: ReadonlyArray<{
    readonly label: string;
    readonly value: ModelSelection | null;
  }> = [{ label: autoLabel, value: null }, ...models];
  const currentFastLabel = models.find((item) => item.current)?.label ?? autoLabel;

  const updatePerson = (patch: Partial<JocaPersonSettings>) => {
    void personSync.change(patch).catch(() => {
      toastManager.add({ type: "error", title: gt`Could not save the model for small tasks` });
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
        toastManager.add({
          type: "success",
          title: next === null ? gt`Monthly cap removed` : gt`Monthly cap saved`,
        });
      })
      .catch(() => {
        toastManager.add({ type: "error", title: gt`Could not save monthly cap` });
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
      toastManager.add({ type: "error", title: gt`Enter a valid amount (e.g. 5,00)` });
      return;
    }
    changeBudget({ minorUnits, action: activeAction });
  };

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

  const budgetStatusText =
    budget === null
      ? environmentId === null
        ? gt`Connect a computer to view spend and limits.`
        : error
          ? gt`Could not read the monthly cap`
          : gt`Loading spend…`
      : budget.minorUnits === null || budget.currency === null
        ? gt`No monthly cap set`
        : inline([
            gt`Spent this month: ${formatSpendAmount(budget.currentMonthSpentMinorUnits, budget.currency, loc)} of ${formatSpendAmount(budget.minorUnits, budget.currency, loc)}`,
            ...(budget.remainingMinorUnits !== null
              ? [
                  gt`Remaining: ${formatSpendAmount(budget.remainingMinorUnits, budget.currency, loc)}`,
                ]
              : []),
            ...(budget.currentMonthReservedMinorUnits > 0
              ? [
                  gt`Reserved in progress: ${formatSpendAmount(budget.currentMonthReservedMinorUnits, budget.currency, loc)}`,
                ]
              : []),
            ...(budget.reached ? [gt`Monthly cap reached`] : []),
          ]);

  const groupChoices: ReadonlyArray<{ readonly id: JocaSpendGroupBy; readonly label: string }> = [
    { id: period === "day" ? "day" : "month", label: period === "day" ? gt`By day` : gt`By month` },
    { id: "assistant", label: gt`By assistant` },
    { id: "routine", label: gt`By routine` },
    { id: "feature", label: gt`By feature` },
    { id: "model", label: gt`By model` },
  ];

  const actionLabels: Record<JocaBudgetAction, string> = {
    fallback: gt`Switch to free option and notify`,
    stop: gt`Stop paid extras and notify`,
  };

  const outside = budget === null ? null : outsideTheCap(budget, loc);
  const outsideText =
    outside === null
      ? null
      : inline([
          ...outside.amounts,
          ...(outside.unknown > 0
            ? [gt`${formatSpendTokens(outside.unknown, loc)} with unknown cost`]
            : []),
        ]);

  return (
    <div className="space-y-6">
      <SettingsSection
        id="gasto-modelo-rapido"
        title={gt`Model for small tasks`}
        description={gt`Used for titles, branch names, commit and pull request text, dictation cleanup, request translation, and routine checks, unless you picked another model for that. Heavy work still uses the model you pick.`}
      >
        <SettingsRow
          title={gt`Model for small tasks`}
          resetAction={
            person.jocaFastModel !== null ? (
              <SettingResetButton
                ariaLabel={gt`Model for small tasks`}
                onClick={() => updatePerson({ jocaFastModel: null })}
              />
            ) : null
          }
          control={
            <Select
              value={currentFastLabel}
              onValueChange={(label) => {
                const picked = fastModelChoices.find((item) => item.label === label);
                if (picked) updatePerson({ jocaFastModel: picked.value });
              }}
            >
              <SelectTrigger
                size="sm"
                className="w-full sm:w-64"
                aria-label={gt`Model for small tasks`}
              >
                <SelectValue>{currentFastLabel}</SelectValue>
              </SelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                {fastModelChoices.map((item) => (
                  <SelectItem key={item.label} value={item.label}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          }
        />
      </SettingsSection>

      <SettingsSection
        id="gasto-teto-mensal"
        title={gt`Monthly cap for paid extras`}
        description={gt`Only applies to services paid by use (never your Claude, Codex, or Gemini plan). Chats on an account you pay by use count towards the cap at an estimated price, but it doesn't stop them.`}
      >
        <SettingsRow
          title={gt`Monthly limit`}
          description={budgetStatusText}
          status={
            <>
              <span className="block">{gt`These services charge in US dollars. The cap counts what this computer spent.`}</span>
              {outsideText === null ? null : (
                <span className="block">
                  <span>{gt`The cap doesn't count`}</span>: {outsideText}
                </span>
              )}
            </>
          }
          control={
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-muted-foreground">USD</span>
              <Input
                size="sm"
                className="w-28"
                inputMode="decimal"
                placeholder="5,00"
                aria-label={gt`Monthly limit`}
                value={activeAmount}
                disabled={cannotSetBudget}
                onChange={(event) => setDraftAmount(event.target.value)}
              />
              <Button size="sm" disabled={cannotSetBudget} onClick={handleSaveBudget}>
                {gt`Save cap`}
              </Button>
              {capMinorUnits !== null ? (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={cannotSetBudget}
                  onClick={() => changeBudget(null)}
                >
                  {gt`Remove cap`}
                </Button>
              ) : null}
            </div>
          }
        />
        <SettingsRow
          title={gt`When the cap is reached`}
          description={capMinorUnits === null ? gt`Set a cap first.` : undefined}
          control={
            <Select
              value={actionLabels[activeAction]}
              onValueChange={(label) => {
                if (capMinorUnits === null) return;
                changeBudget({
                  minorUnits: capMinorUnits,
                  action: label === actionLabels.stop ? "stop" : "fallback",
                });
              }}
              disabled={cannotSetBudget || capMinorUnits === null}
            >
              <SelectTrigger
                size="sm"
                className="w-full sm:w-64"
                aria-label={gt`When the cap is reached`}
              >
                <SelectValue>{actionLabels[activeAction]}</SelectValue>
              </SelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                <SelectItem value={actionLabels.fallback}>{actionLabels.fallback}</SelectItem>
                <SelectItem value={actionLabels.stop}>{actionLabels.stop}</SelectItem>
              </SelectPopup>
            </Select>
          }
        />
      </SettingsSection>

      <SettingsSection
        id="gasto-resumo"
        title={gt`Where usage went`}
        description={gt`Plan usage is shown as activity and tokens, never money. Free local work and unknown paid costs stay separate.`}
        headerAction={
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              size="xs"
              variant={period === "day" ? "secondary" : "ghost-muted"}
              onClick={() => {
                setPeriod("day");
                if (groupBy === "month") setGroupBy("day");
              }}
            >
              {gt`By day`}
            </Button>
            <Button
              size="xs"
              variant={period === "month" ? "secondary" : "ghost-muted"}
              onClick={() => {
                setPeriod("month");
                if (groupBy === "day") setGroupBy("month");
              }}
            >
              {gt`By month`}
            </Button>
            <Button
              size="xs"
              variant="outline"
              disabled={loading || environmentId === null}
              onClick={reload}
            >
              {gt`Refresh`}
            </Button>
          </div>
        }
      >
        {environmentId === null ? (
          <SettingsRow title={gt`Connect a computer to view spend and limits.`} />
        ) : error ? (
          <SettingsRow title={gt`Could not load spend summary`} description={error} />
        ) : summary === null ? (
          <SettingsRow title={gt`Loading spend…`} />
        ) : (
          <>
            <SettingsRow
              title={planTitle(summary.plan, gt)}
              description={planText(summary.plan, gt)}
            />
            <SettingsRow title={gt`Paid separately`} description={paidText(summary.paid, gt)} />
            <SettingsRow title={gt`Costs nothing`} description={freeText(summary.free, gt)} />
            <div className="flex flex-wrap gap-1 px-3 py-2 sm:px-4">
              {groupChoices.map((choice) => (
                <Button
                  key={choice.id}
                  size="xs"
                  variant={groupBy === choice.id ? "secondary" : "ghost-muted"}
                  onClick={() => setGroupBy(choice.id)}
                >
                  {choice.label}
                </Button>
              ))}
            </div>
            {summary.buckets.length === 0 ? (
              <SettingsRow title={gt`No usage recorded in this period`} />
            ) : (
              summary.buckets.map((bucket) => (
                <SettingsRow
                  key={bucket.key}
                  title={<span data-joca-sem-traducao>{bucketTitle(bucket)}</span>}
                  description={<SpendBucketMeta bucket={bucket} />}
                />
              ))
            )}
          </>
        )}
      </SettingsSection>

      <SettingsSection
        id="gasto-travao-rotinas"
        title={gt`Routine spend brake`}
        description={gt`If a routine uses more than 3 times its usual day, spends 5 dollars in a day on services paid separately, or runs much more often than its schedule (over 60 times an hour when it has none), Joca Studio pauses it, stops what it was doing, and asks whether to turn it back on. If you do, it won't ask again about the same amount.`}
      >
        {summary && summary.suspensions.length > 0 ? (
          summary.suspensions.map((item) => (
            <SettingsRow
              key={`${item.routineId}:${item.suspendedAt}`}
              title={<span data-joca-sem-traducao="nome">{item.routineName}</span>}
              description={suspensionText(item, gt)}
              status={gt`Paused on ${formatSpendDay(item.suspendedAt, summary.timeZone, loc)}`}
            />
          ))
        ) : (
          <SettingsRow title={gt`No routines have been paused by the spend brake.`} />
        )}
      </SettingsSection>
    </div>
  );
}

export const renderSection: JocaSettingsRenderer = () => <GastoDefinicoes />;
