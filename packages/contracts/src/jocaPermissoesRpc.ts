import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";

import { EnvironmentAuthorizationError } from "./auth.ts";
import {
  JocaAssistantsSuspendInput,
  JocaAssistantsSuspendResult,
  JocaPermissionDecideInput,
  JocaPermissionDecideResult,
  JocaPermissionError,
  JocaPermissionSetInput,
  JocaPermissionSetResult,
  JocaPermissionsSnapshot,
  JocaPermissionsSubscribeInput,
  JocaPermissionVoiceInput,
  JocaRequestReadInput,
  JocaRequestWhole,
} from "./jocaPermissoes.ts";

export const methods = {
  jocaPermissionsSubscribe: "joca.permissionsSubscribe",
  jocaPermissionDecide: "joca.permissionDecide",
  // A method of its own: a server too old to check a spoken answer refuses it.
  jocaPermissionDecideByVoice: "joca.permissionDecideByVoice",
  jocaRequestRead: "joca.requestRead",
  jocaPermissionSet: "joca.permissionSet",
  jocaAssistantsSuspend: "joca.assistantsSuspend",
} as const;

const error = Schema.Union([JocaPermissionError, EnvironmentAuthorizationError]);

export const rpcs = [
  Rpc.make(methods.jocaPermissionsSubscribe, {
    payload: JocaPermissionsSubscribeInput,
    success: JocaPermissionsSnapshot,
    error,
    stream: true,
  }),
  Rpc.make(methods.jocaPermissionDecide, {
    payload: JocaPermissionDecideInput,
    success: JocaPermissionDecideResult,
    error,
  }),
  Rpc.make(methods.jocaPermissionDecideByVoice, {
    payload: JocaPermissionVoiceInput,
    success: JocaPermissionDecideResult,
    error,
  }),
  Rpc.make(methods.jocaRequestRead, {
    payload: JocaRequestReadInput,
    success: JocaRequestWhole,
    error,
  }),
  Rpc.make(methods.jocaPermissionSet, {
    payload: JocaPermissionSetInput,
    success: JocaPermissionSetResult,
    error,
  }),
  Rpc.make(methods.jocaAssistantsSuspend, {
    payload: JocaAssistantsSuspendInput,
    success: JocaAssistantsSuspendResult,
    error,
  }),
] as const;
