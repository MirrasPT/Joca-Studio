import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts";

import type { JocaSettingsAccess, JocaSettingsSection } from "./tipos.ts";

const withMachine = ({ server }: JocaSettingsAccess) =>
  server === null ? ("needs-setup" as const) : ("available" as const);

export const sections: ReadonlyArray<JocaSettingsSection> = [
  {
    id: "memory",
    groupId: "assistants",
    order: 20,
    title: { en: "Memory", pt: "Memória" },
    help: {
      en: "What agents remember about you, about each project and what each assistant noted. See it, correct it, delete it.",
      pt: "O que os agentes se lembram sobre ti, sobre cada projeto e o que cada assistente apontou. Vês, corriges e apagas.",
    },
    options: [
      {
        kind: "data",
        key: "jocaMemory",
        targetId: "joca-memoria",
        title: { en: "What each one knows", pt: "O que cada um sabe" },
        terms: [
          "memory",
          "memória",
          "remember",
          "lembrar",
          "esquecer",
          "forget",
          "notas",
          "o que sabe de mim",
        ],
        scope: "person",
        availability: withMachine,
      },
      {
        kind: "value",
        key: "jocaMemoryReviewEvery",
        targetId: "joca-memoria-revisao",
        title: { en: "Save by itself", pt: "Guardar sozinha" },
        terms: ["review", "revisão", "automática", "automatic", "guardar", "desfazer", "undo"],
        scope: "machine",
        availability: withMachine,
        defaultValue: DEFAULT_SERVER_SETTINGS.jocaMemoryReviewEvery,
        restore: "on-its-own",
        read: ({ server }) => (server ?? DEFAULT_SERVER_SETTINGS).jocaMemoryReviewEvery,
        write: ({ updateServer }, value) => updateServer({ jocaMemoryReviewEvery: Number(value) }),
        reset: ({ updateServer }) =>
          updateServer({ jocaMemoryReviewEvery: DEFAULT_SERVER_SETTINGS.jocaMemoryReviewEvery }),
      },
      {
        kind: "value",
        key: "jocaMemoryReviewAllChats",
        targetId: "joca-memoria-todos",
        title: { en: "Also in your other chats", pt: "Também nos teus outros chats" },
        terms: ["review", "revisão", "privacidade", "privacy", "chats", "conversas"],
        scope: "machine",
        availability: withMachine,
        defaultValue: DEFAULT_SERVER_SETTINGS.jocaMemoryReviewAllChats,
        restore: "on-its-own",
        read: ({ server }) => (server ?? DEFAULT_SERVER_SETTINGS).jocaMemoryReviewAllChats,
        write: ({ updateServer }, value) =>
          updateServer({ jocaMemoryReviewAllChats: value === true }),
        reset: ({ updateServer }) =>
          updateServer({
            jocaMemoryReviewAllChats: DEFAULT_SERVER_SETTINGS.jocaMemoryReviewAllChats,
          }),
      },
      {
        kind: "action",
        key: "jocaMemoryFolder",
        targetId: "joca-memoria-pasta",
        title: { en: "Folder of yours", pt: "Pasta tua" },
        terms: ["folder", "pasta", "notes", "notas", "brain", "link", "ligar", "ficheiros"],
        scope: "machine",
        availability: withMachine,
      },
    ],
  },
];
