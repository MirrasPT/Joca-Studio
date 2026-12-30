import { JOCA_SETTING_ORIGINS, type JocaPersonSettings } from "@t3tools/contracts";
import type { JocaSettingsSection, JocaSettingsText, JocaSettingsValue } from "./tipos.ts";

function choice<
  K extends
    | "jocaTranslatorMode"
    | "jocaTranslatorModel"
    | "jocaTranslatorExplanations"
    | "jocaTranslatorDetail"
    | "jocaTranslatorInstructions"
    | "jocaTranslatorTerms",
>(
  key: K,
  targetId: string,
  title: JocaSettingsText,
  terms: string[],
  restore: "with-group" | "on-its-own" = "with-group",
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
    id: "tradutor",
    groupId: "voice",
    order: 30,
    title: { en: "Request translator", pt: "Tradutor de pedidos" },
    help: {
      en: "See how your words translate into technical terms.",
      pt: "Vê como se diz em termos técnicos o que pediste.",
    },
    options: [
      choice(
        "jocaTranslatorMode",
        "tradutor-modo",
        { en: "When to translate", pt: "Quando traduzir" },
        ["profissionalizar", "make professional", "automático", "button", "chat", "assistente"],
      ),
      choice(
        "jocaTranslatorModel",
        "tradutor-modelo",
        { en: "Translation model", pt: "Modelo de tradução" },
        ["modelo", "intelligence"],
      ),
      choice(
        "jocaTranslatorExplanations",
        "tradutor-explicacoes",
        { en: "Terms to explain", pt: "Termos a explicar" },
        ["termos novos", "explanations"],
      ),
      choice(
        "jocaTranslatorDetail",
        "tradutor-detalhe",
        { en: "Length of explanations", pt: "Tamanho das explicações" },
        ["explicações", "curtas", "completas", "detail"],
      ),
      // What the person wrote is never lost by restoring the group.
      choice(
        "jocaTranslatorInstructions",
        "tradutor-instrucoes",
        { en: "Your instructions", pt: "As tuas instruções" },
        ["instruções", "prompt", "tom", "nível"],
        "on-its-own",
      ),
      choice(
        "jocaTranslatorTerms",
        "tradutor-termos",
        { en: "Your terms", pt: "Os teus termos" },
        ["glossário", "vocabulário", "dicionário", "glossary", "vocabulary"],
        "on-its-own",
      ),
    ],
  },
];
