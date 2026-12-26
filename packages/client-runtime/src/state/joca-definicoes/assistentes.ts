import type { JocaSettingsSection } from "./tipos.ts";

export const sections: ReadonlyArray<JocaSettingsSection> = [
  {
    id: "assistants",
    groupId: "assistants",
    order: 5,
    title: { en: "Assistants", pt: "Assistentes" },
    help: {
      en: "Each one has its own chat, folder and memory.",
      pt: "Cada um tem o seu chat, a sua pasta e a sua memória.",
    },
    options: [
      {
        kind: "action",
        key: "jocaAssistants",
        targetId: "assistentes",
        title: { en: "Create and edit assistants", pt: "Criar e editar assistentes" },
        terms: ["assistant", "assistente", "agent", "agente", "bot", "novo", "apagar", "imagem"],
        scope: "assistant",
        availability: () => "available",
      },
    ],
  },
];
