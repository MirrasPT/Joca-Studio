/** Keeps the two screen recording shortcuts registered as chosen on this computer. */
import type { JocaStart } from "@t3tools/client-runtime/joca/arranque";
import type { JocaShortcutSetResult } from "@t3tools/contracts";
import { getMessages, msg } from "gt-react";

import { toastManager } from "~/components/ui/toast";
import {
  ensureClientSettingsHydrated,
  getClientSettings,
  subscribeClientSettings,
} from "~/hooks/useSettings";
import type { MessageResolver } from "~/i18n/messages";
import { isJocaAssistantWindow } from "../assistente/janela";
import { ponteDosAtalhos } from "../atalhos/ponte";
import { pressRecordShortcut } from "./atalhos";
import { ponteDoEcra } from "./ponte";
import { openJocaScreenPicker } from "./SeletorAberto";

const SHORTCUTS = [
  { command: "joca.screen.record", key: "jocaScreenRecordShortcut" },
  { command: "joca.screen.mark", key: "jocaScreenMarkShortcut" },
] as const;
type ScreenShortcutCommand = (typeof SHORTCUTS)[number]["command"];

const registrations = new Map<ScreenShortcutCommand, JocaShortcutSetResult>();
const watchers = new Set<() => void>();
export const readScreenShortcut = (command: ScreenShortcutCommand) =>
  registrations.get(command) ?? null;
export const watchScreenShortcuts = (listener: () => void) => {
  watchers.add(listener);
  return () => {
    watchers.delete(listener);
  };
};

const warn = async (title: Parameters<MessageResolver>[0]) => {
  const m = await getMessages();
  toastManager.add({ type: "error", title: m(title) ?? "" });
};

export const start: JocaStart = () => {
  const keys = ponteDosAtalhos();
  if (!keys || !ponteDoEcra() || isJocaAssistantWindow) return;
  let disposed = false;
  const asked = new Map<ScreenShortcutCommand, string>();
  const sync = () => {
    const settings = getClientSettings();
    for (const { command, key } of SHORTCUTS) {
      const shortcut = settings[key];
      const serialized = JSON.stringify(shortcut);
      const changed = asked.get(command) !== serialized;
      // One that was refused is tried again: whoever had the keys may have let them go.
      if (!changed && (shortcut === null || registrations.get(command)?.registered)) continue;
      asked.set(command, serialized);
      void keys
        .set({ command, shortcut })
        .then((result) => {
          if (disposed || asked.get(command) !== serialized) return;
          registrations.set(command, result);
          for (const listener of watchers) listener();
          if (changed && shortcut && !result.registered) {
            void warn(
              msg("A screen recording shortcut is unavailable. Choose another in Settings."),
            );
          }
        })
        .catch(() =>
          warn(msg("A screen recording shortcut is unavailable. Choose another in Settings.")),
        );
    }
  };
  const stop = [
    keys.onFired(({ command, phase }) => {
      if (command !== "joca.screen.record" || phase !== "down") return;
      if (!pressRecordShortcut({ openPicker: openJocaScreenPicker })) {
        void warn(msg("Open a chat to record the screen, then press the shortcut again."));
      }
    }),
  ];
  void ensureClientSettingsHydrated().then(() => {
    if (disposed) return;
    stop.push(subscribeClientSettings(sync));
    sync();
  });
  return () => {
    disposed = true;
    for (const off of stop) off();
    for (const { command } of SHORTCUTS) {
      void keys.set({ command, shortcut: null }).catch(() => undefined);
    }
  };
};
