import { JOCA_SETTING_ORIGINS, type KeybindingShortcut } from "@t3tools/contracts";
import type { JocaSettingsSection } from "./tipos.ts";

const availability = () =>
  (globalThis as { jocaDesktop?: { vozFora?: { supported: boolean } } }).jocaDesktop?.vozFora
    ?.supported
    ? ("available" as const)
    : ("hidden" as const);
/** A browser records for chats too, and keeps here what did not reach them. */
const everywhere = () => "available" as const;
const shortcut = JOCA_SETTING_ORIGINS.jocaGlobalVoiceShortcut;
const days = JOCA_SETTING_ORIGINS.jocaVoiceHistoryDays;
const limit = JOCA_SETTING_ORIGINS.jocaVoiceHistoryLimitMb;

export const sections: ReadonlyArray<JocaSettingsSection> = [
  {
    id: "external-dictation",
    groupId: "voice",
    order: 5,
    title: { en: "Dictate in any program", pt: "Ditar em qualquer programa" },
    help: {
      en: "Only this computer can insert or copy these words.",
      pt: "Só este computador pode colar ou copiar o ditado.",
    },
    options: [
      {
        kind: "value",
        key: "jocaGlobalVoiceShortcut",
        restore: "with-group",
        targetId: "voice-global",
        title: { en: "Global dictation shortcut", pt: "Atalho para ditar em qualquer programa" },
        terms: ["voice", "atalho", "ditado", "voz", "shortcut"],
        scope: "device",
        availability,
        defaultValue: shortcut.defaultValue,
        read: ({ client }) => client.jocaGlobalVoiceShortcut,
        write: ({ updateClient }, value: KeybindingShortcut | null) =>
          updateClient({ jocaGlobalVoiceShortcut: value }),
        reset: ({ updateClient }) =>
          updateClient({ jocaGlobalVoiceShortcut: shortcut.defaultValue }),
      },
      {
        kind: "action",
        key: "externalVoicePictures",
        targetId: "voice-pictures",
        title: { en: "Window screenshots for cleanup", pt: "Prints da janela para a limpeza" },
        terms: ["prints", "screenshot", "captura", "excluir", "exclude", "window"],
        scope: "device",
        availability,
      },
      {
        kind: "action",
        key: "jocaVoiceStyles",
        targetId: "voice-styles",
        title: { en: "Writing style by program", pt: "Estilo de escrita por programa" },
        terms: ["style", "estilo", "instruções"],
        scope: "device",
        availability,
      },
      {
        kind: "value",
        key: "jocaVoiceHistoryDays",
        restore: "on-its-own",
        targetId: "voice-keep",
        title: { en: "Keep dictations for", pt: "Guardar ditados durante" },
        terms: ["retention", "guardar", "prazo", "apagar"],
        scope: "device",
        availability: everywhere,
        defaultValue: days.defaultValue,
        read: ({ client }) => client.jocaVoiceHistoryDays,
        write: ({ updateClient }, value: number) => updateClient({ jocaVoiceHistoryDays: value }),
        reset: ({ updateClient }) => updateClient({ jocaVoiceHistoryDays: days.defaultValue }),
      },
      {
        kind: "value",
        key: "jocaVoiceHistoryLimitMb",
        restore: "on-its-own",
        targetId: "voice-space",
        title: { en: "Space for recordings, in MB", pt: "Espaço para as gravações, em MB" },
        terms: ["space", "disk", "espaço", "disco", "limpar", "clear"],
        scope: "device",
        availability: everywhere,
        defaultValue: limit.defaultValue,
        read: ({ client }) => client.jocaVoiceHistoryLimitMb,
        write: ({ updateClient }, value: number) =>
          updateClient({ jocaVoiceHistoryLimitMb: value }),
        reset: ({ updateClient }) => updateClient({ jocaVoiceHistoryLimitMb: limit.defaultValue }),
      },
      {
        kind: "data",
        key: "externalVoiceHistory",
        targetId: "voice-history",
        title: { en: "Dictation history", pt: "Histórico de ditado" },
        terms: ["history", "histórico", "ouvir", "play", "copiar", "copy"],
        scope: "device",
        availability: everywhere,
      },
    ],
  },
];
