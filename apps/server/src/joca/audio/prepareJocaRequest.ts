import * as Effect from "effect/Effect";
import * as Translator from "../tradutor/JocaTranslator.ts";

export const prepareJocaRequest = Effect.fn("JocaAudio.prepareJocaRequest")(function* (
  input: Parameters<Translator.JocaTranslator["Service"]["prepareJocaRequest"]>[0],
) {
  return yield* (yield* Translator.JocaTranslator).prepareJocaRequest(input);
});
