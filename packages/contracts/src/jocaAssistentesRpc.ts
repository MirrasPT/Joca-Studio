import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";

import { EnvironmentAuthorizationError } from "./auth.ts";
import {
  JocaAssistantCreateInput,
  JocaAssistantDeleteInput,
  JocaAssistantDeleteResult,
  JocaAssistantFromBackupInput,
  JocaAssistantImageSetInput,
  JocaAssistantImportEndInput,
  JocaAssistantImportRetryResult,
  JocaAssistantLeaveInput,
  JocaAssistantLeaveResult,
  JocaAssistantMoveInput,
  JocaAssistantMoveResult,
  JocaAssistantReceiveInput,
  JocaAssistantReceiveResult,
  JocaAssistantResult,
  JocaAssistantRoutinesStartResult,
  JocaAssistantsError,
  JocaAssistantsInBackupInput,
  JocaAssistantsInBackupResult,
  JocaAssistantSkillsReadInput,
  JocaAssistantSkillsResult,
  JocaAssistantSkillsSetInput,
  JocaAssistantsSnapshot,
  JocaAssistantUpdateInput,
} from "./jocaAssistentes.ts";

export const methods = {
  jocaAssistantsSubscribe: "joca.assistantsSubscribe",
  jocaAssistantCreate: "joca.assistantCreate",
  jocaAssistantUpdate: "joca.assistantUpdate",
  jocaAssistantImageSet: "joca.assistantImageSet",
  jocaAssistantDelete: "joca.assistantDelete",
  jocaAssistantImportRetry: "joca.assistantImportRetry",
  jocaAssistantImportEnd: "joca.assistantImportEnd",
  jocaAssistantSkillsRead: "joca.assistantSkillsRead",
  jocaAssistantSkillsSet: "joca.assistantSkillsSet",
  jocaAssistantLeave: "joca.assistantLeave",
  jocaAssistantReceive: "joca.assistantReceive",
  jocaAssistantMoveRead: "joca.assistantMoveRead",
  jocaAssistantRoutinesStart: "joca.assistantRoutinesStart",
  jocaAssistantRoutinesStop: "joca.assistantRoutinesStop",
  jocaAssistantsInBackup: "joca.assistantsInBackup",
  jocaAssistantFromBackup: "joca.assistantFromBackup",
} as const;

const error = Schema.Union([JocaAssistantsError, EnvironmentAuthorizationError]);

export const rpcs = [
  Rpc.make(methods.jocaAssistantsSubscribe, {
    payload: Schema.Struct({}),
    success: JocaAssistantsSnapshot,
    error,
    stream: true,
  }),
  Rpc.make(methods.jocaAssistantCreate, {
    payload: JocaAssistantCreateInput,
    success: JocaAssistantResult,
    error,
  }),
  Rpc.make(methods.jocaAssistantUpdate, {
    payload: JocaAssistantUpdateInput,
    success: JocaAssistantResult,
    error,
  }),
  Rpc.make(methods.jocaAssistantImageSet, {
    payload: JocaAssistantImageSetInput,
    success: JocaAssistantResult,
    error,
  }),
  Rpc.make(methods.jocaAssistantDelete, {
    payload: JocaAssistantDeleteInput,
    success: JocaAssistantDeleteResult,
    error,
  }),
  Rpc.make(methods.jocaAssistantImportRetry, {
    payload: Schema.Struct({}),
    success: JocaAssistantImportRetryResult,
    error,
  }),
  Rpc.make(methods.jocaAssistantImportEnd, {
    payload: JocaAssistantImportEndInput,
    success: JocaAssistantImportRetryResult,
    error,
  }),
  Rpc.make(methods.jocaAssistantSkillsRead, {
    payload: JocaAssistantSkillsReadInput,
    success: JocaAssistantSkillsResult,
    error,
  }),
  Rpc.make(methods.jocaAssistantSkillsSet, {
    payload: JocaAssistantSkillsSetInput,
    success: JocaAssistantSkillsResult,
    error,
  }),
  Rpc.make(methods.jocaAssistantLeave, {
    payload: JocaAssistantLeaveInput,
    success: JocaAssistantLeaveResult,
    error,
  }),
  Rpc.make(methods.jocaAssistantReceive, {
    payload: JocaAssistantReceiveInput,
    success: JocaAssistantReceiveResult,
    error,
  }),
  Rpc.make(methods.jocaAssistantMoveRead, {
    payload: JocaAssistantMoveInput,
    success: JocaAssistantMoveResult,
    error,
  }),
  Rpc.make(methods.jocaAssistantRoutinesStart, {
    payload: JocaAssistantMoveInput,
    success: JocaAssistantRoutinesStartResult,
    error,
  }),
  Rpc.make(methods.jocaAssistantRoutinesStop, {
    payload: JocaAssistantLeaveInput,
    success: Schema.Struct({}),
    error,
  }),
  Rpc.make(methods.jocaAssistantsInBackup, {
    payload: JocaAssistantsInBackupInput,
    success: JocaAssistantsInBackupResult,
    error,
  }),
  Rpc.make(methods.jocaAssistantFromBackup, {
    payload: JocaAssistantFromBackupInput,
    success: JocaAssistantReceiveResult,
    error,
  }),
] as const;
