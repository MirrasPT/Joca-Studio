import {
  type JocaSettingsText,
  personChoiceName,
  personChoiceValue,
} from "@t3tools/client-runtime/state/joca-definicoes";
import { createPersonSync, type PersonConflict } from "@t3tools/client-runtime/state/joca-pessoa";
import {
  createPersonMachinesAtom,
  createPersonSettingsPut,
  personPushResult,
} from "@t3tools/client-runtime/state/joca-pessoa-comandos";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { type JocaPortableClientKey, jocaPersonSetting } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { getMessages, msg } from "gt-react-native";
import { useSyncExternalStore } from "react";
import { Alert } from "react-native";

import { environmentCatalog } from "../../connection/catalog";
import { connectionAtomRuntime } from "../../connection/runtime";
import type { Preferences } from "../../persistence/mobile-preferences";
import { appAtomRegistry } from "../../state/atom-registry";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { serverEnvironment } from "../../state/server";
import { linguaDaSessao } from "../i18n/texto";

/** The phone's own settings that also exist, with the same values, on the computer. */
export const PORTABLE_KEYS = [
  "followUpBehavior",
  "language",
  "mathRenderingEnabled",
  "notificationsOnlyWhenNeeded",
  "openThreadsAtLastUserMessage",
  "sidebarThreadGroupTint",
  "toolCallVisibility",
  "usageLimitsShowUsed",
] as const satisfies ReadonlyArray<JocaPortableClientKey & keyof Preferences>;

const putCommand = createPersonSettingsPut(connectionAtomRuntime);
const machinesAtom = createPersonMachinesAtom(environmentCatalog, serverEnvironment);
const portable: ReadonlySet<string> = new Set(PORTABLE_KEYS);

const preferences = (): Preferences | null => {
  const result = appAtomRegistry.get(mobilePreferencesAtom);
  return AsyncResult.isSuccess(result) ? result.value : null;
};

/** Each of them one word or a switch, so two are the same when they are equal. */
const portablePreferences = (): Readonly<Record<string, unknown>> | null => {
  const current = preferences();
  return (
    current &&
    Object.fromEntries(
      PORTABLE_KEYS.map((key) => [key, current[key] ?? jocaPersonSetting(key)?.defaultValue]),
    )
  );
};

async function savePreferences(patch: Partial<Preferences>): Promise<void> {
  const result = await runAtomCommand(appAtomRegistry, saveMobilePreferences, patch);
  if (result._tag === "Failure") throw new Error("This phone could not save the settings.");
}

export const settingsText = ({ en, pt }: JocaSettingsText): string =>
  linguaDaSessao() === "pt-PT" ? pt : en;

// The error may carry the choices themselves, and those can be the person's own words.
const report = () => console.warn("[joca] person settings did not sync");

export const personSync = createPersonSync({
  local: async () => portablePreferences(),
  adopt: (values, seen) => {
    const current = portablePreferences();
    return savePreferences(
      Object.fromEntries(
        Object.entries(values).filter(
          ([key]) => portable.has(key) && (seen === undefined || current?.[key] === seen[key]),
        ),
      ),
    );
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
  load: () => preferences()?.jocaPerson ?? {},
  save: (jocaPerson) => savePreferences({ jocaPerson }),
  onConflicts: (conflicts) => {
    void getMessages().then((m) => {
      // Android drops an alert opened over another, so each waits for the one before.
      const ask = ([conflict, ...rest]: ReadonlyArray<PersonConflict>): void => {
        if (conflict === undefined) return;
        const { key } = conflict;
        if ("variants" in conflict) {
          Alert.alert(
            m(msg("Dictionary: the words of two machines were joined")),
            m(
              msg`No longer a variant, because another machine uses it for another word: ${{ variants: conflict.variants.map(({ variant, word }) => `${variant} (${word})`).join(", ") }}.`,
            ),
            [{ text: m(msg("OK")), onPress: () => ask(rest) }],
          );
          return;
        }
        const { kept, lost } = conflict;
        Alert.alert(
          m(
            msg`${{ setting: settingsText(personChoiceName(key)) }}: two machines had different choices`,
          ),
          m(
            msg`Kept: ${{ kept: settingsText(personChoiceValue(key, kept)) }}. The other: ${{ other: settingsText(personChoiceValue(key, lost)) }}.`,
          ),
          [
            { text: m(msg("Keep")), style: "cancel", onPress: () => ask(rest) },
            {
              text: m(msg("Use the other")),
              onPress: () => {
                void personSync
                  .change({ [key]: lost })
                  .then(() => ask(rest))
                  .catch(() =>
                    Alert.alert(m(msg("Couldn't save the change")), undefined, [
                      { text: m(msg("OK")), onPress: () => ask(rest) },
                    ]),
                  );
              },
            },
          ],
        );
      };
      ask(conflicts);
    });
  },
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
  const stops = [
    appAtomRegistry.subscribe(machinesAtom, run),
    appAtomRegistry.subscribe(mobilePreferencesAtom, run),
  ];
  run();
  return () => {
    for (const stop of stops) stop();
  };
}
