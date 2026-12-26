import {
  type JocaScreenCancelInput,
  type JocaScreenDeleteInput,
  type JocaScreenGetInput,
  type JocaScreenListInput,
  type JocaScreenPrepareInput,
  type JocaScreenTranscribeInput,
  type JocaScreenVideoToolInput,
  WS_METHODS,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as SpeechModelStore from "../../speech/SpeechModelStore.ts";
import * as JocaEcra from "./JocaEcra.ts";

export const handlers = Effect.gen(function* () {
  const ecra = yield* JocaEcra.JocaEcra;
  return {
    [WS_METHODS.jocaScreenPrepare]: (input: JocaScreenPrepareInput) => ecra.prepare(input),
    [WS_METHODS.jocaScreenGet]: (input: JocaScreenGetInput) => ecra.get(input),
    [WS_METHODS.jocaScreenList]: (input: JocaScreenListInput) => ecra.list(input),
    [WS_METHODS.jocaScreenDelete]: (input: JocaScreenDeleteInput) => ecra.deleteRecording(input),
    [WS_METHODS.jocaScreenStatus]: () => ecra.status,
    [WS_METHODS.jocaScreenTranscribe]: (input: JocaScreenTranscribeInput) => ecra.transcribe(input),
    [WS_METHODS.jocaScreenCancel]: (input: JocaScreenCancelInput) => ecra.cancel(input),
    [WS_METHODS.jocaScreenVideoTool]: (input: JocaScreenVideoToolInput) => ecra.videoTool(input),
  };
});

export const services = JocaEcra.layer.pipe(Layer.provide(SpeechModelStore.layer));
