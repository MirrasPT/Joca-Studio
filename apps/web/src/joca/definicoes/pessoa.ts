import { createPersonSync, type PersonConflict } from "@t3tools/client-runtime/state/joca-pessoa";
import {
  createPersonMachinesAtom,
  createPersonSettingsPut,
  personPushResult,
} from "@t3tools/client-runtime/state/joca-pessoa-comandos";
import {
  type JocaSettingsText,
  personChoiceName,
  personChoiceValue,
} from "@t3tools/client-runtime/state/joca-definicoes";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { JOCA_PORTABLE_CLIENT_KEYS, JocaPersonEntries } from "@t3tools/contracts";
import * as Equal from "effect/Equal";
import { getLocale, getMessages, msg } from "gt-react";
import { useSyncExternalStore } from "react";

import { toastManager } from "~/components/ui/toast";
import { connectionAtomRuntime } from "~/connection/runtime";
import { environmentCatalog } from "~/connection/catalog";
import { getLocalStorageItem, setLocalStorageItem } from "~/hooks/useLocalStorage";
import {
  flushClientSettings,
  getClientSettings,
  isClientSettingsHydrated,
  persistClientSettingsUpdate,
  refreshClientSettings,
  subscribeClientSettings,
  subscribeClientSettingsHydration,
} from "~/hooks/useSettings";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { serverEnvironment } from "~/state/server";
import { isJocaAssistantWindow } from "../assistente/janela";

const STORAGE_KEY = "joca:person-settings:v1";

const putCommand = createPersonSettingsPut(connectionAtomRuntime);
const machinesAtom = createPersonMachinesAtom(environmentCatalog, serverEnvironment);

export const inLanguage = ({ en, pt }: JocaSettingsText) => (getLocale() === "pt-PT" ? pt : en);

/** One notice per choice, so taking the other of one leaves the rest as they are. */
function announce(conflicts: ReadonlyArray<PersonConflict>): void {
  void getMessages().then((m) => {
    for (const conflict of conflicts) {
      const { key } = conflict;
      if ("variants" in conflict) {
        const { variants } = conflict;
        toastManager.add({
          type: "info",
          timeout: 0,
          title: m(msg("Dictionary: the words of two machines were joined")),
          description: m(
            msg`No longer a variant, because another machine uses it for another word: ${{ variants: variants.map(({ variant, word }) => `${variant} (${word})`).join(", ") }}.`,
          ),
        });
        continue;
      }
      const { kept, lost } = conflict;
      const id = toastManager.add({
        type: "info",
        // The app may open with nobody looking: it waits for an answer.
        timeout: 0,
        title: m(
          msg`${{ setting: inLanguage(personChoiceName(key)) }}: two machines had different choices`,
        ),
        description: m(
          msg`Kept: ${{ kept: inLanguage(personChoiceValue(key, kept)) }}. The other: ${{ other: inLanguage(personChoiceValue(key, lost)) }}.`,
        ),
        actionProps: {
          children: m(msg("Use the other")),
          onClick: () => {
            toastManager.close(id);
            void personSync.change({ [key]: lost }).catch(() => {
              toastManager.add({
                type: "error",
                title: m(msg("Couldn't save the change")),
              });
            });
          },
        },
      });
    }
  });
}

// The error may carry the choices themselves, and those can be the person's own words.
const report = () => console.error("[joca] person settings did not sync");

export const personSync = createPersonSync({
  follows: isJocaAssistantWindow,
  local: async () => {
    if (!isClientSettingsHydrated()) return null;
    await refreshClientSettings();
    // A value only on screen is not compared: after a restart the old one would pass for new.
    await flushClientSettings();
    const settings = getClientSettings();
    return Object.fromEntries(JOCA_PORTABLE_CLIENT_KEYS.map((key) => [key, settings[key]]));
  },
  adopt: async (values, seen) => {
    await persistClientSettingsUpdate((settings) => ({
      ...settings,
      ...Object.fromEntries(
        Object.entries(values).filter(
          ([key]) =>
            seen === undefined || Equal.equals(settings[key as keyof typeof settings], seen[key]),
        ),
      ),
    }));
  },
  machines: () => appAtomRegistry.get(machinesAtom),
  push: async (environmentId, entries) => {
    const result = await runAtomCommand(
      appAtomRegistry,
      putCommand,
      { environmentId, input: { entries } },
      { reportFailure: false },
    );
    return personPushResult(result);
  },
  load: () => {
    try {
      return getLocalStorageItem(STORAGE_KEY, JocaPersonEntries) ?? {};
    } catch {
      return {};
    }
  },
  save: async (entries) => setLocalStorageItem(STORAGE_KEY, entries, JocaPersonEntries),
  onConflicts: announce,
  onError: report,
  after: (ms, work) => {
    const timer = setTimeout(work, ms);
    return () => clearTimeout(timer);
  },
});

export function usePersonSettings() {
  return useSyncExternalStore(personSync.subscribe, personSync.settings, personSync.settings);
}

export function usePersonSyncStatus() {
  return useSyncExternalStore(personSync.subscribe, personSync.status, personSync.status);
}

export function startPersonSync(): () => void {
  const run = () => void personSync.run();
  // Another window or tab wrote down a choice.
  const fromOtherWindow = ({ key }: StorageEvent) => {
    if (key === STORAGE_KEY) run();
  };
  window.addEventListener("storage", fromOtherWindow);
  const stops = [
    appAtomRegistry.subscribe(machinesAtom, run),
    subscribeClientSettings(run),
    subscribeClientSettingsHydration(run),
    () => window.removeEventListener("storage", fromOtherWindow),
  ];
  run();
  return () => {
    for (const stop of stops) stop();
  };
}
