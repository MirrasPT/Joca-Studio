import type { JocaSettingsAccess, JocaSettingsSection } from "./tipos.ts";

const withMachine = ({ server }: JocaSettingsAccess) =>
  server === null ? ("needs-setup" as const) : ("available" as const);

export const sections: ReadonlyArray<JocaSettingsSection> = [
  {
    id: "assistants-computer",
    groupId: "machines",
    order: 20,
    title: { en: "Assistants' computer", pt: "Computador dos assistentes" },
    help: {
      en: "A separate computer inside this machine, where each assistant has its own screen and browser. You can watch the screens, take the mouse and keyboard, and give them back.",
      pt: "Um computador à parte dentro desta máquina, onde cada assistente tem o seu ecrã e o seu browser. Podes ver os ecrãs, assumir o rato e o teclado e devolvê-los.",
    },
    options: [
      {
        kind: "action",
        key: "jocaVirtualComputer",
        targetId: "assistants-computer",
        title: { en: "Set up and turn on", pt: "Montar e ligar" },
        terms: ["virtual computer", "computador virtual", "linux", "instalar", "install"],
        scope: "machine",
        availability: withMachine,
      },
      {
        kind: "data",
        key: "jocaVirtualScreens",
        targetId: "assistants-computer-screens",
        title: { en: "Screens of the assistants", pt: "Ecrãs dos assistentes" },
        terms: ["screen", "ecrã", "ver", "watch", "rato", "teclado", "controlo", "browser"],
        scope: "machine",
        availability: withMachine,
      },
      {
        kind: "action",
        key: "jocaVirtualShares",
        targetId: "assistants-computer-folders",
        title: { en: "Folders the assistants see", pt: "Pastas que os assistentes veem" },
        terms: ["shared folder", "pasta partilhada", "ficheiros", "files"],
        scope: "machine",
        availability: withMachine,
      },
    ],
  },
];
