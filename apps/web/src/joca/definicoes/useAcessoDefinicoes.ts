import { useAtomValue } from "@effect/atom-react";
import type { JocaSettingsAccess } from "@t3tools/client-runtime/state/joca-definicoes";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ServerSettingsPatch } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import { updateClientSettings, useClientSettings } from "~/hooks/useSettings";
import { usePrimaryEnvironmentId } from "~/state/environments";
import { localEnvironmentIdAtom } from "~/state/primaryEnvironment";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { ambienteDoJocaAtom } from "../assistente/casa";
import { personSync, usePersonSettings } from "./pessoa";

const noServerSettingsAtom = Atom.make(() => null).pipe(Atom.keepAlive);

/** Saves on a machine and rejects when it did not, so the caller can say so. */
export function useSaveServerSettings() {
  const save = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: false });
  return async (environmentId: EnvironmentId | null, patch: ServerSettingsPatch) => {
    if (environmentId === null) throw new Error("No machine is connected.");
    const result = await save({ environmentId, input: { patch } });
    if (result._tag === "Failure") throw squashAtomCommandFailure(result);
  };
}

function useServerSettingsOf(environmentId: EnvironmentId | null) {
  return useAtomValue(
    environmentId === null
      ? noServerSettingsAtom
      : serverEnvironment.settingsValueAtom(environmentId),
  );
}

/** Where the assistants work and the notices are kept: their machine or, without one, this computer. */
export function useAssistantsMachine(): EnvironmentId | null {
  const home = useAtomValue(ambienteDoJocaAtom);
  const local = useAtomValue(localEnvironmentIdAtom);
  return home ?? local;
}

/** What the areas' options read and change: this device and the machine it runs on. */
export function useJocaSettingsAccess(): JocaSettingsAccess {
  const environmentId = usePrimaryEnvironmentId();
  const client = useClientSettings();
  const server = useServerSettingsOf(environmentId);
  const save = useSaveServerSettings();
  return {
    client,
    server,
    person: usePersonSettings(),
    updateClient: updateClientSettings,
    updateServer: (patch) => save(environmentId, patch),
    updatePerson: personSync.change,
  };
}
