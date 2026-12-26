import { createJocaSpendCommands, spendDateRange } from "@t3tools/client-runtime/state/joca-gasto";
import type {
  AssistantId,
  EnvironmentId,
  JocaBudgetSetInput,
  JocaSpendGroupBy,
  JocaSpendSummary,
  ScheduledTaskId,
} from "@t3tools/contracts";
import { useEffect, useState } from "react";

import { connectionAtomRuntime } from "../../connection/runtime";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { usePersonSettings } from "../definicoes/pessoa";

export const spendCommands = createJocaSpendCommands(connectionAtomRuntime);

interface SpendLoadState {
  readonly key: string | null;
  readonly summary: JocaSpendSummary | null;
  readonly error: string | null;
}

export function useJocaSpendSummary(input: {
  readonly environmentId: EnvironmentId | null;
  readonly period: "day" | "month";
  readonly groupBy: JocaSpendGroupBy;
  readonly assistantId?: AssistantId | undefined;
  readonly routineId?: ScheduledTaskId | undefined;
}) {
  const { environmentId, period, groupBy, assistantId, routineId } = input;
  const timeZone = usePersonSettings().jocaMonthlyBudget?.timeZone;
  const [nonce, setNonce] = useState(0);
  const [state, setState] = useState<SpendLoadState>({ key: null, summary: null, error: null });

  const requestKey =
    environmentId === null
      ? null
      : JSON.stringify([
          environmentId,
          period,
          groupBy,
          assistantId ?? null,
          routineId ?? null,
          timeZone ?? null,
          nonce,
        ]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetches spend summary from the selected server when filters or refresh change
  useEffect(() => {
    if (environmentId === null || requestKey === null) return;
    let cancelled = false;
    const range = spendDateRange(period, undefined, timeZone);
    void spendCommands
      .readSummary(appAtomRegistry, environmentId, {
        from: range.from,
        to: range.to,
        groupBy,
        ...(assistantId === undefined ? {} : { assistantId }),
        ...(routineId === undefined ? {} : { routineId }),
      })
      .then((result) => {
        if (cancelled) return;
        setState({ key: requestKey, summary: result, error: null });
      })
      .catch((cause) => {
        if (cancelled) return;
        setState({
          key: requestKey,
          summary: null,
          error: cause instanceof Error ? cause.message : String(cause),
        });
      });
    return () => {
      cancelled = true;
    };
  }, [environmentId, period, groupBy, assistantId, routineId, timeZone, requestKey]);

  const reload = () => {
    setNonce((value) => value + 1);
  };

  const saveBudget = async (budgetInput: JocaBudgetSetInput) => {
    if (environmentId === null) throw new Error("No machine connected.");
    const result = await spendCommands.saveBudget(appAtomRegistry, environmentId, budgetInput);
    setState((current) =>
      current.summary === null
        ? current
        : { ...current, summary: { ...current.summary, budget: result.budget } },
    );
    return result;
  };

  const matched = requestKey !== null && state.key === requestKey;
  return {
    summary: environmentId === null ? null : state.summary,
    loading: requestKey !== null && !matched,
    error: matched ? state.error : null,
    reload,
    saveBudget,
  };
}
