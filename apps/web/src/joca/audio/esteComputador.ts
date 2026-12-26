/** Dictation on a computer is written down by that computer, whatever was chosen before. */
import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import {
  getEnvironmentSpeechStatus,
  selectEnvironmentSpeechModel,
} from "@t3tools/client-runtime/voice-input";
import type { EnvironmentId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { Atom } from "effect/reactivity";
import { getMessages, msg } from "gt-react";

import { toastManager } from "../../components/ui/toast";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { runEnvironmentSpeech } from "../../speech/runEnvironmentSpeech";
import { chooseAudioDestination, readAudioChoice } from "../../speech/voiceConsent";
import { environmentPresentations } from "../../state/presentation";
import { localEnvironmentIdAtom } from "../../state/primaryEnvironment";
import { environmentSession } from "../../state/session";

/** This computer, once it is known to transcribe. */
export const ownTranscriberAtom = Atom.make((get) => {
  const here = get(localEnvironmentIdAtom);
  if (!here) return null;
  const { serverConfig } = get(environmentPresentations.presentationAtom(here)) ?? {};
  return serverConfig?.environment.capabilities.voiceTranscription === true ? here : null;
}).pipe(Atom.withLabel("joca-audio-own-transcriber"));

const preparedAtom = Atom.family((id: EnvironmentId) =>
  Atom.make((get) => Option.getOrNull(get(environmentSession.preparedConnectionValueAtom(id)))),
);

/** The computer dictation has to move away from, if it was left on another machine. */
export function machineToLeave(
  choice: ReturnType<typeof readAudioChoice>,
  here: EnvironmentId,
): EnvironmentId | null {
  if (!choice || choice === "off" || choice.destination.kind !== "environment") return null;
  const { environmentId } = choice.destination;
  return environmentId === here ? null : environmentId;
}

/** Keeps the model the person had, unless this computer is ready with one of its own. */
async function carryModel(from: PreparedConnection, to: PreparedConnection): Promise<void> {
  const [before, here] = await Promise.all([
    runEnvironmentSpeech(getEnvironmentSpeechStatus(from)),
    runEnvironmentSpeech(getEnvironmentSpeechStatus(to)),
  ]);
  if (!before.supported || !here.supported || here.state !== "missing-model") return;
  if (before.modelId !== here.modelId)
    await runEnvironmentSpeech(selectEnvironmentSpeechModel(to, before.modelId));
}

export function transcribeOnThisComputer(): () => void {
  const move = () => {
    const here = appAtomRegistry.get(ownTranscriberAtom);
    const environmentId = here && machineToLeave(readAudioChoice(), here);
    if (!here || !environmentId) return;
    chooseAudioDestination({ kind: "environment", environmentId: here });
    void getMessages().then((m) =>
      toastManager.add({
        type: "info",
        title: m(msg("What you dictate here is now transcribed on this computer.")),
      }),
    );
    const [from, to] = [environmentId, here].map((id) => appAtomRegistry.get(preparedAtom(id)));
    if (from && to)
      void carryModel(from, to).catch((error: unknown) =>
        console.warn("[joca] the dictation model of the other machine was not kept", error),
      );
  };
  return appAtomRegistry.subscribe(ownTranscriberAtom, move, { immediate: true });
}
