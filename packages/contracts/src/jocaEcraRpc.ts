import * as Schema from "effect/Schema";
import { Rpc } from "effect/rpc";

import { EnvironmentAuthorizationError } from "./auth.ts";
import {
  JocaScreenCancelInput,
  JocaScreenDeleteInput,
  JocaScreenError,
  JocaScreenGetInput,
  JocaScreenListInput,
  JocaScreenListResult,
  JocaScreenPrepareInput,
  JocaScreenPrepareResult,
  JocaScreenRecord,
  JocaScreenStatusResult,
  JocaScreenTranscribeInput,
  JocaScreenTranscript,
  JocaScreenVideoTool,
  JocaScreenVideoToolInput,
} from "./jocaEcra.ts";

export const methods = {
  jocaScreenPrepare: "joca.screenPrepare",
  jocaScreenGet: "joca.screenGet",
  jocaScreenList: "joca.screenList",
  jocaScreenDelete: "joca.screenDelete",
  jocaScreenStatus: "joca.screenStatus",
  jocaScreenTranscribe: "joca.screenTranscribe",
  jocaScreenCancel: "joca.screenCancel",
  jocaScreenVideoTool: "joca.screenVideoTool",
} as const;

const error = Schema.Union([JocaScreenError, EnvironmentAuthorizationError]);

export const rpcs = [
  Rpc.make(methods.jocaScreenPrepare, {
    payload: JocaScreenPrepareInput,
    success: JocaScreenPrepareResult,
    error,
  }),
  Rpc.make(methods.jocaScreenGet, {
    payload: JocaScreenGetInput,
    success: Schema.NullOr(JocaScreenRecord),
    error,
  }),
  Rpc.make(methods.jocaScreenList, {
    payload: JocaScreenListInput,
    success: JocaScreenListResult,
    error,
  }),
  Rpc.make(methods.jocaScreenDelete, {
    payload: JocaScreenDeleteInput,
    success: Schema.Struct({ deleted: Schema.Boolean }),
    error,
  }),
  Rpc.make(methods.jocaScreenStatus, {
    payload: Schema.Struct({}),
    success: JocaScreenStatusResult,
    error,
  }),
  Rpc.make(methods.jocaScreenTranscribe, {
    payload: JocaScreenTranscribeInput,
    success: JocaScreenTranscript,
    error,
  }),
  Rpc.make(methods.jocaScreenCancel, {
    payload: JocaScreenCancelInput,
    success: Schema.Struct({ cancelled: Schema.Boolean }),
    error,
  }),
  Rpc.make(methods.jocaScreenVideoTool, {
    payload: JocaScreenVideoToolInput,
    success: JocaScreenVideoTool,
    error,
  }),
] as const;
