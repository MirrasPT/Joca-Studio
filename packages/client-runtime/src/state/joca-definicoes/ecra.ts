import {
  JOCA_SETTING_ORIGINS,
  type JocaScreenPreparationPolicy,
  type KeybindingShortcut,
} from "@t3tools/contracts";

import type { JocaSettingsSection } from "./tipos.ts";

/** Shortcuts that work in any program are only of the desktop app. */
const inDesktopApp = () => {
  const desktop = (globalThis as { jocaDesktop?: { ecra?: unknown; atalhos?: unknown } })
    .jocaDesktop;
  return desktop?.ecra && desktop.atalhos ? ("available" as const) : ("hidden" as const);
};
const record = JOCA_SETTING_ORIGINS.jocaScreenRecordShortcut;
const mark = JOCA_SETTING_ORIGINS.jocaScreenMarkShortcut;

export const sections: ReadonlyArray<JocaSettingsSection> = [
  {
    id: "screen-recording",
    groupId: "voice",
    order: 50,
    title: { en: "Screen recording", pt: "Gravação de ecrã" },
    help: {
      en: "Record the screen while explaining. Choose whether video stays on this computer.",
      pt: "Grava o ecrã enquanto explicas. Escolhe se o vídeo fica sempre neste computador.",
    },
    options: [
      {
        kind: "value",
        key: "jocaScreenPreparation",
        targetId: "ecra-preparacao",
        title: { en: "Who prepares the recording", pt: "Quem prepara a gravação" },
        terms: [
          "screen",
          "ecra",
          "ecrã",
          "video",
          "vídeo",
          "gravacao",
          "gravação",
          "gemini",
          "antigravity",
          "ffmpeg",
          "local",
          "computador",
          "privacidade",
        ],
        scope: "person",
        availability: () => "available",
        defaultValue: "gemini-if-connected",
        // Restoring lets the video leave this computer again, so it is never done along with others.
        restore: "on-its-own",
        read: ({ person }) => person.jocaScreenPreparation,
        write: ({ updatePerson }, value: JocaScreenPreparationPolicy) =>
          updatePerson({ jocaScreenPreparation: value }),
        reset: ({ updatePerson }) => updatePerson({ jocaScreenPreparation: "gemini-if-connected" }),
      },
      {
        kind: "value",
        key: "jocaScreenRecordShortcut",
        targetId: "ecra-atalho-gravar",
        title: { en: "Shortcut to record the screen", pt: "Atalho para gravar o ecrã" },
        terms: ["shortcut", "atalho", "screen", "ecra", "ecrã", "gravar", "record"],
        scope: "device",
        availability: inDesktopApp,
        defaultValue: record.defaultValue,
        restore: "with-group",
        read: ({ client }) => client.jocaScreenRecordShortcut,
        write: ({ updateClient }, value: KeybindingShortcut | null) =>
          updateClient({ jocaScreenRecordShortcut: value }),
        reset: ({ updateClient }) =>
          updateClient({ jocaScreenRecordShortcut: record.defaultValue }),
      },
      {
        kind: "value",
        key: "jocaScreenMarkShortcut",
        targetId: "ecra-atalho-marcar",
        title: { en: "Shortcut to mark a moment", pt: "Atalho para marcar um momento" },
        terms: ["shortcut", "atalho", "mark", "marcar", "momento", "moment"],
        scope: "device",
        availability: inDesktopApp,
        defaultValue: mark.defaultValue,
        restore: "with-group",
        read: ({ client }) => client.jocaScreenMarkShortcut,
        write: ({ updateClient }, value: KeybindingShortcut | null) =>
          updateClient({ jocaScreenMarkShortcut: value }),
        reset: ({ updateClient }) => updateClient({ jocaScreenMarkShortcut: mark.defaultValue }),
      },
    ],
  },
];
