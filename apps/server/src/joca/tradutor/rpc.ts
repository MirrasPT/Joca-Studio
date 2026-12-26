import {
  type JocaCorrectionForget,
  type JocaRequestPrepare,
  type JocaRequestWaiting,
  type JocaTermsSeen,
  type JocaRequestCorrect,
  type JocaTranslatorScope,
  type JocaTranslatorOverride,
  WS_METHODS,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as ServerEnvironment from "../../environment/ServerEnvironment.ts";
import * as Gate from "./gate.ts";
import * as Translator from "./JocaTranslator.ts";

/** The person chose to wait, and can cancel. */
const BUTTON_LIMIT_MS = 30_000;

export const handlers = Effect.gen(function* () {
  const service = yield* Translator.JocaTranslator;
  const gate = yield* Gate.JocaRequestGate;
  const environmentId = yield* (yield* ServerEnvironment.ServerEnvironment).getEnvironmentId;
  return {
    [WS_METHODS.jocaRequestPrepare]: ({
      threadId,
      original,
      locale,
      button,
      alreadyTranslated,
    }: JocaRequestPrepare) =>
      service.prepareJocaRequest({
        jobId: threadId,
        target: { kind: "thread", threadId, environmentId },
        original,
        locale,
        cleanup: null,
        mode: button ? "manual" : "auto",
        frameRefs: [],
        alreadyTranslated,
        limitMs: BUTTON_LIMIT_MS,
      }),
    [WS_METHODS.jocaRequestCorrect]: (input: JocaRequestCorrect) => service.correct(input),
    [WS_METHODS.jocaTranslatorRead]: ({ threadId }: JocaTranslatorScope) => service.read(threadId),
    [WS_METHODS.jocaTranslatorSet]: (input: JocaTranslatorOverride) => service.set(input),
    [WS_METHODS.jocaRequestSendAsIs]: ({ threadId, messageId }: JocaRequestWaiting) =>
      gate.sendAsIs(threadId, messageId),
    [WS_METHODS.jocaTermsSeen]: ({ terms }: JocaTermsSeen) => service.seen(terms),
    [WS_METHODS.jocaCorrections]: () => service.corrections,
    [WS_METHODS.jocaCorrectionForget]: (input: JocaCorrectionForget) => service.forget(input),
  };
});
export const services = Translator.layer;
