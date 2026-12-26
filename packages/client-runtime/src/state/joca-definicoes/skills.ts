import type { JocaSettingsSection } from "./tipos.ts";

export const sections: ReadonlyArray<JocaSettingsSection> = [
  {
    id: "skills",
    groupId: "integrations-skills",
    order: 20,
    title: { en: "Skills", pt: "Skills" },
    help: {
      en: "Things your agents know how to do. Switch each one, add one from a link or a folder, or have an assistant write it.",
      pt: "Coisas que os teus agentes sabem fazer. Liga e desliga cada uma, junta uma de um link ou de uma pasta, ou pede a um assistente que a escreva.",
    },
    options: [
      {
        kind: "action",
        key: "jocaSkills",
        targetId: "joca-skills",
        title: { en: "Skills on this machine", pt: "Skills desta máquina" },
        terms: ["skill", "install", "instalar", "link", "github", "desligar", "apagar", "escrever"],
        scope: "machine",
        availability: ({ server }) => (server === null ? "needs-setup" : "available"),
      },
    ],
  },
];
