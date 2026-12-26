import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts";

import type { JocaSettingsAccess, JocaSettingsSection } from "./tipos.ts";

const withMachine = ({ server }: JocaSettingsAccess) =>
  server === null ? ("needs-setup" as const) : ("available" as const);

export const sections: ReadonlyArray<JocaSettingsSection> = [
  {
    id: "voice-conversation",
    groupId: "voice",
    order: 4,
    title: { en: "Voice conversation", pt: "Conversa por voz" },
    help: {
      en: "The computer voice runs on your machine, without the internet after the first download.",
      pt: "A voz do computador corre na tua máquina, sem internet depois de descarregada uma vez.",
    },
    options: [
      {
        kind: "value",
        key: "jocaLiveVoz",
        restore: "with-group",
        targetId: "live-voice",
        title: { en: "Voice", pt: "Voz" },
        terms: ["voice", "voz", "homem", "mulher", "male", "female", "tiny voca"],
        scope: "device",
        availability: () => "available",
        defaultValue: DEFAULT_CLIENT_SETTINGS.jocaLiveVoz,
        read: ({ client }) => client.jocaLiveVoz,
        write: ({ updateClient }, value) =>
          updateClient({ jocaLiveVoz: value === "F07" ? "F07" : "M02" }),
        reset: ({ updateClient }) =>
          updateClient({ jocaLiveVoz: DEFAULT_CLIENT_SETTINGS.jocaLiveVoz }),
      },
      {
        kind: "action",
        key: "jocaPronuncias",
        targetId: "live-pronunciations",
        title: { en: "Pronunciations", pt: "Pronúncias" },
        terms: ["pronunciation", "pronúncia", "nomes", "names", "inglês", "english", "github"],
        scope: "machine",
        availability: withMachine,
      },
    ],
  },
];
