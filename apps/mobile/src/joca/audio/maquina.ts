/** Which machine writes down what is said to this phone. */
import { resolveEnvironmentMachineKind, type EnvironmentId } from "@t3tools/contracts";
import { getEnvironmentSpeechStatus } from "@t3tools/client-runtime/voice-input";
import { takesJocaAudios } from "@t3tools/client-runtime/state/joca-audio-link";
import { voiceM4aMode } from "@t3tools/shared/speech";
import * as Effect from "effect/Effect";
import { AsyncResult, Atom } from "effect/reactivity";

import {
  hasEnvironmentVoiceCapture,
  runSpeech,
  voiceConnectionAtom,
  voiceGrantAtom,
  voiceGrantKnownAtom,
  voiceSpeechStatusAtom,
} from "../../features/voice-input/voiceDestination";
import { appAtomRegistry } from "../../state/atom-registry";
import { mobilePreferencesAtom } from "../../state/preferences";
import { environmentPresentations } from "../../state/presentation";
import { pickJocaAudioMachine } from "./escolherMaquina";

const canTranscribe = (status: { readonly supported: boolean; readonly state?: string }) =>
  status.supported && status.state !== "missing-model";

/**
 * True while a recording may wait for a machine, which may be off or out of reach now. False sends
 * dictation the old way: to a cloud service, to a machine without the queue, or to this phone.
 */
export const jocaAudioOpenAtom = Atom.make((get) => {
  const preferences = get(mobilePreferencesAtom);
  if (
    !hasEnvironmentVoiceCapture ||
    !AsyncResult.isSuccess(preferences) ||
    preferences.value.dictationEnabled === false
  )
    return false;
  const chosen = get(voiceGrantAtom)?.destination;
  if (chosen?.kind === "cloud") return false;
  const known = [...get(environmentPresentations.presentationsAtom)].filter(
    ([id, { serverConfig }]) =>
      (!chosen || chosen.environmentId === id) &&
      serverConfig?.environment.capabilities.jocaAudioQueue === true,
  );
  return known.some(([id]) => {
    const status = AsyncResult.getOrElse(get(voiceSpeechStatusAtom(id)), () => null);
    return status === null || canTranscribe(status);
  });
}).pipe(Atom.withLabel("joca-audio-open"));

/** The same, for one chat: its own machine must be able to take the text from another's queue. */
export const jocaAudioOpensToAtom = Atom.family((chat: EnvironmentId) =>
  Atom.make(
    (get) =>
      takesJocaAudios(
        get(environmentPresentations.presentationsAtom).get(chat)?.serverConfig ?? null,
      ) && get(jocaAudioOpenAtom),
  ).pipe(Atom.withLabel("joca-audio-opens-to")),
);

async function isReady(id: EnvironmentId): Promise<boolean> {
  const prepared = appAtomRegistry.get(voiceConnectionAtom(id));
  if (!prepared) return false;
  return runSpeech(
    getEnvironmentSpeechStatus(prepared).pipe(
      Effect.timeout("10 seconds"),
      Effect.map(canTranscribe),
    ),
  ).catch(() => false);
}

/** Whether every machine it may go to reads the phone's own file, a tenth the size of raw audio. */
export function machinesReadM4a(): boolean {
  const capabilities = [...appAtomRegistry.get(environmentPresentations.presentationsAtom)]
    .map(([, { serverConfig }]) => serverConfig?.environment.capabilities)
    .filter((known) => known?.jocaAudioQueue === true);
  return capabilities.length > 0 && capabilities.every((known) => voiceM4aMode(known) === "decode");
}

export async function pickMachine(
  connected: ReadonlyArray<EnvironmentId>,
): Promise<EnvironmentId | null> {
  const chosen = appAtomRegistry.get(voiceGrantKnownAtom)
    ? (appAtomRegistry.get(voiceGrantAtom)?.destination ?? null)
    : undefined;
  // With a cloud service chosen, only what its spending cap refused comes here.
  if (chosen?.kind === "cloud")
    return connected.includes(chosen.environmentId) ? chosen.environmentId : null;
  const known = appAtomRegistry.get(environmentPresentations.presentationsAtom);
  return pickJocaAudioMachine(
    chosen,
    connected.map((id) => ({
      id,
      kind: resolveEnvironmentMachineKind(known.get(id)?.serverConfig ?? null),
    })),
    isReady,
  );
}
