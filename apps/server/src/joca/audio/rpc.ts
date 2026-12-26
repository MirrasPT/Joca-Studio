import {
  type JocaAudioAction,
  type JocaAudioEnqueue,
  type JocaAudioGetInput,
  type JocaAudioPost,
  type JocaAudioReadInput,
  type JocaAudioSubscribeInput,
  WS_METHODS,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import * as JocaAudio from "./JocaAudio.ts";

export const handlers = Effect.gen(function* () {
  const audio = yield* JocaAudio.JocaAudio;
  return {
    [WS_METHODS.jocaAudioEnqueue]: (input: JocaAudioEnqueue) => audio.enqueue(input),
    [WS_METHODS.jocaAudioSubscribe]: (_input: JocaAudioSubscribeInput) => audio.updates,
    [WS_METHODS.jocaAudioGet]: ({ jobId }: JocaAudioGetInput) => audio.get(jobId),
    [WS_METHODS.jocaAudioRead]: (input: JocaAudioReadInput) => audio.read(input),
    [WS_METHODS.jocaAudioAction]: (input: JocaAudioAction) => audio.action(input),
    [WS_METHODS.jocaAudioPost]: (input: JocaAudioPost) => audio.post(input),
  };
});

export const services = JocaAudio.layer;
