import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
  runAtomCommand,
} from "@t3tools/client-runtime/state/runtime";
import {
  type JocaVoiceShortcutAnswer,
  type JocaVoiceShortcutAsk,
  WS_METHODS,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";

import { connectionAtomRuntime } from "../../connection/runtime";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { localEnvironmentIdAtom } from "../../state/primaryEnvironment";

const asksAtom = createEnvironmentRpcSubscriptionAtomFamily(connectionAtomRuntime, {
  label: "environment-data:joca:voice-shortcut-asks",
  tag: WS_METHODS.jocaVoiceShortcutFollow,
});
const answerCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:joca:voice-shortcut-answer",
  tag: WS_METHODS.jocaVoiceShortcutAnswer,
});

/** Answers this computer's own server, never another machine's: the keys are the ones on this desk. */
export function followShortcutAsks(
  answer: (ask: JocaVoiceShortcutAsk) => Promise<JocaVoiceShortcutAnswer>,
): () => void {
  let unfollow: (() => void) | undefined;
  let following: string | null = null;
  const answered = new Set<string>();
  let queue: Promise<void> = Promise.resolve();
  const follow = () => {
    const environmentId = appAtomRegistry.get(localEnvironmentIdAtom);
    if (environmentId === following) return;
    unfollow?.();
    unfollow = undefined;
    following = environmentId;
    answered.clear();
    if (environmentId === null) return;
    unfollow = appAtomRegistry.subscribe(
      asksAtom({ environmentId, input: {} }),
      (result) => {
        if (!AsyncResult.isSuccess(result)) return;
        const waiting = new Set(result.value.asks.map(({ requestId }) => requestId));
        // A restarted server counts from the start again.
        for (const id of answered) if (!waiting.has(id)) answered.delete(id);
        for (const ask of result.value.asks) {
          if (answered.has(ask.requestId)) continue;
          answered.add(ask.requestId);
          queue = queue
            .then(async () => {
              await runAtomCommand(
                appAtomRegistry,
                answerCommand,
                { environmentId, input: await answer(ask) },
                { reportFailure: false },
              );
            })
            .catch(() => console.warn("[voice] the shortcut asked in a chat was not changed"));
        }
      },
      { immediate: true },
    );
  };
  const stop = appAtomRegistry.subscribe(localEnvironmentIdAtom, follow);
  follow();
  return () => {
    stop();
    unfollow?.();
  };
}
