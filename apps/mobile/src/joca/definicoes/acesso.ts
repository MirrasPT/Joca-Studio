import { useAtomValue } from "@effect/atom-react";
import {
  JOCA_SETTINGS_CATALOG,
  type JocaSettingsAccess,
  type JocaSettingsGroupId,
} from "@t3tools/client-runtime/state/joca-definicoes";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { type ClientSettings, DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { AsyncResult, Atom } from "effect/reactivity";

import type { Preferences } from "../../persistence/mobile-preferences";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { useAmbienteDoJocaCasa } from "../assistente/casa";
import { personSync, PORTABLE_KEYS, usePersonSettings } from "./pessoa";
import { JOCA_SETTINGS_RENDERERS } from "./seccoes";

const noServerSettingsAtom = Atom.make(() => null).pipe(Atom.keepAlive);

/** The computer's settings this phone keeps too, under the same name and with the same values. */
const SHARED_KEYS: ReadonlyArray<keyof ClientSettings & keyof Preferences> = [
  ...PORTABLE_KEYS,
  "jocaVoicePauseMedia",
];
const isShared = (key: string) => (SHARED_KEYS as ReadonlyArray<string>).includes(key);

/** What the areas' options read and change here: this phone and the machine with the assistants. */
export function useJocaSettingsAccess(): JocaSettingsAccess {
  const preferences = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences, { reportFailure: false });
  const environmentId = useAmbienteDoJocaCasa();
  const server = useAtomValue(
    environmentId === null
      ? noServerSettingsAtom
      : serverEnvironment.settingsValueAtom(environmentId),
  );
  const saveServer = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: false });
  const stored = AsyncResult.isSuccess(preferences) ? preferences.value : {};
  return {
    client: {
      ...DEFAULT_CLIENT_SETTINGS,
      ...Object.fromEntries(
        SHARED_KEYS.flatMap((key) => (stored[key] === undefined ? [] : [[key, stored[key]]])),
      ),
    },
    server,
    person: usePersonSettings(),
    updateClient: async (patch) => {
      if (!Object.keys(patch).every(isShared)) {
        throw new Error("This choice can only be changed on the computer.");
      }
      const result = await savePreferences(patch as Partial<Preferences>);
      if (result._tag === "Failure") throw squashAtomCommandFailure(result);
    },
    updateServer: async (patch) => {
      if (environmentId === null) throw new Error("No machine is connected.");
      const result = await saveServer({ environmentId, input: { patch } });
      if (result._tag === "Failure") throw squashAtomCommandFailure(result);
    },
    updatePerson: personSync.change,
  };
}

/** The sections areas registered for a group that also draw something on the phone. */
export function areaSectionsOf(group: JocaSettingsGroupId, access: JocaSettingsAccess) {
  return JOCA_SETTINGS_CATALOG.filter(
    (section) =>
      section.groupId === group &&
      // An area draws nothing for a section that only makes sense on the computer.
      (JOCA_SETTINGS_RENDERERS[section.area]?.(section) ?? null) !== null &&
      section.options.some((option) => option.availability(access) !== "hidden"),
  );
}
