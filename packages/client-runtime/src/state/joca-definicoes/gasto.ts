import { JOCA_SETTING_ORIGINS, type JocaPersonSettings } from "@t3tools/contracts";

import type { JocaSettingsSection, JocaSettingsText, JocaSettingsValue } from "./tipos.ts";

function personOption<K extends "jocaFastModel" | "jocaMonthlyBudget">(
  key: K,
  targetId: string,
  title: JocaSettingsText,
  terms: ReadonlyArray<string>,
  restore: JocaSettingsValue["restore"],
): JocaSettingsValue<JocaPersonSettings[K]> {
  const { defaultValue } = JOCA_SETTING_ORIGINS[key];
  return {
    key,
    targetId,
    title,
    terms,
    scope: "person",
    kind: "value",
    restore,
    availability: () => "available",
    defaultValue: defaultValue as JocaPersonSettings[K],
    read: ({ person }) => person[key],
    write: ({ updatePerson }, value) => updatePerson({ [key]: value }),
    reset: ({ updatePerson }) => updatePerson({ [key]: defaultValue }),
  };
}

export const sections: ReadonlyArray<JocaSettingsSection> = [
  {
    id: "gasto",
    groupId: "intelligence",
    order: 20,
    title: { en: "Spend and limits", pt: "Quanto gasta e limites" },
    help: {
      en: "See where usage went, choose a fast model for small tasks, and set a monthly cap for paid extras.",
      pt: "Vê para onde foi o uso, escolhe um modelo rápido para tarefas pequenas e define um teto mensal para o que se paga à parte.",
    },
    options: [
      personOption(
        "jocaFastModel",
        "gasto-modelo-rapido",
        { en: "Model for small tasks", pt: "Modelo para tarefas pequenas" },
        ["modelo rápido", "fast model", "barato", "cheap", "títulos", "limpeza", "tradução"],
        "with-group",
      ),
      personOption(
        "jocaMonthlyBudget",
        "gasto-teto-mensal",
        { en: "Monthly cap for paid extras", pt: "Teto mensal para o que se paga à parte" },
        ["teto", "limite", "budget", "cap", "gasto", "spend", "custo", "cost", "mensal"],
        // Restoring the group must not lift a cap the person set.
        "on-its-own",
      ),
      {
        kind: "data",
        key: "jocaSpendOverview",
        targetId: "gasto-resumo",
        title: { en: "Usage and spend summary", pt: "Resumo do que gasta" },
        terms: ["gasto", "spend", "por dia", "por mês", "assistente", "rotina", "plano"],
        scope: "person",
        availability: () => "available",
      },
      {
        kind: "data",
        key: "jocaRoutineBrake",
        targetId: "gasto-travao-rotinas",
        title: { en: "Routine spend brake", pt: "Travão de rotinas" },
        terms: ["travão", "brake", "rotina", "dispara", "suspensa", "suspended"],
        scope: "person",
        availability: () => "available",
      },
    ],
  },
];
