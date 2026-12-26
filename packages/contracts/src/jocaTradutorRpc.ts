import * as Schema from "effect/Schema";
import { Rpc } from "effect/rpc";
import { EnvironmentAuthorizationError } from "./auth.ts";
import {
  JocaCorrection,
  JocaCorrectionForget,
  JocaPreparedRequest,
  JocaRequestCorrect,
  JocaRequestPrepare,
  JocaRequestWaiting,
  JocaTermsSeen,
  JocaTranslatorError,
  JocaTranslatorOverride,
  JocaTranslatorPreferences,
  JocaTranslatorScope,
} from "./jocaTradutor.ts";

export const methods = {
  jocaRequestPrepare: "joca.requestPrepare",
  jocaRequestCorrect: "joca.requestCorrect",
  jocaTranslatorRead: "joca.translatorRead",
  jocaTranslatorSet: "joca.translatorSet",
  jocaRequestSendAsIs: "joca.requestSendAsIs",
  jocaTermsSeen: "joca.termsSeen",
  jocaCorrections: "joca.corrections",
  jocaCorrectionForget: "joca.correctionForget",
} as const;
const error = Schema.Union([JocaTranslatorError, EnvironmentAuthorizationError]);
export const rpcs = [
  Rpc.make(methods.jocaRequestPrepare, {
    payload: JocaRequestPrepare,
    success: JocaPreparedRequest,
    error,
  }),
  Rpc.make(methods.jocaRequestCorrect, {
    payload: JocaRequestCorrect,
    success: Schema.Void,
    error,
  }),
  Rpc.make(methods.jocaTranslatorRead, {
    payload: JocaTranslatorScope,
    success: JocaTranslatorPreferences,
    error,
  }),
  Rpc.make(methods.jocaTranslatorSet, {
    payload: JocaTranslatorOverride,
    success: JocaTranslatorPreferences,
    error,
  }),
  Rpc.make(methods.jocaRequestSendAsIs, {
    payload: JocaRequestWaiting,
    success: Schema.Void,
    error,
  }),
  Rpc.make(methods.jocaTermsSeen, { payload: JocaTermsSeen, success: Schema.Void, error }),
  Rpc.make(methods.jocaCorrections, {
    payload: Schema.Struct({}),
    success: Schema.Array(JocaCorrection),
    error,
  }),
  Rpc.make(methods.jocaCorrectionForget, {
    payload: JocaCorrectionForget,
    success: Schema.Void,
    error,
  }),
] as const;
