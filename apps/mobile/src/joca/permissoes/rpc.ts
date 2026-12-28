import { useAtomValue } from "@effect/atom-react";
import { createJocaAssistantsAtoms } from "@t3tools/client-runtime/state/joca-assistentes";
import {
  createJocaPermissionCommands,
  createJocaPermissionsAtoms,
} from "@t3tools/client-runtime/state/joca-permissoes";
import type {
  AssistantId,
  EnvironmentId,
  JocaActivityHistoryInput,
  JocaChatYoloSetInput,
  JocaChatPermissionRemoveInput,
  JocaPermissionDecideInput,
  JocaPermissionSetInput,
  JocaPermissionVoiceInput,
} from "@t3tools/contracts";

import { connectionAtomRuntime } from "../../connection/runtime";
import { useEnvironmentQuery } from "../../state/query";
import { correr } from "../avisos/rpc";

const permissionsLive = createJocaPermissionsAtoms(connectionAtomRuntime);
const assistantsLive = createJocaAssistantsAtoms(connectionAtomRuntime);
const commands = createJocaPermissionCommands(connectionAtomRuntime);

export const decidePermission = (environmentId: EnvironmentId, input: JocaPermissionDecideInput) =>
  correr(commands.decide, environmentId, input);
/** A spoken «yes» or «no»; the server only takes it for what can be undone. */
export const decidePermissionByVoice = (
  environmentId: EnvironmentId,
  input: JocaPermissionVoiceInput,
) => correr(commands.decideByVoice, environmentId, input);
export const setPermission = (environmentId: EnvironmentId, input: JocaPermissionSetInput) =>
  correr(commands.set, environmentId, input);
export const removeChatPermission = (
  environmentId: EnvironmentId,
  input: JocaChatPermissionRemoveInput,
) => correr(commands.removeFromChat, environmentId, input);
export const setChatYolo = (environmentId: EnvironmentId, input: JocaChatYoloSetInput) =>
  correr(commands.setYolo, environmentId, input);
export const suspendAssistants = (environmentId: EnvironmentId, suspended: boolean) =>
  correr(commands.suspend, environmentId, { suspended });
export const readHistory = (environmentId: EnvironmentId, input: JocaActivityHistoryInput) =>
  correr(commands.history, environmentId, input);

export function usePermissions(environmentId: EnvironmentId, assistantId?: AssistantId) {
  return useEnvironmentQuery(
    permissionsLive({ environmentId, input: assistantId === undefined ? {} : { assistantId } }),
  );
}

export function useAssistants(environmentId: EnvironmentId) {
  return useEnvironmentQuery(assistantsLive({ environmentId, input: {} }));
}

/** The server decides; these only hide what it would refuse. */
export const useCanDecide = (environmentId: EnvironmentId) =>
  useAtomValue(commands.decide.permissionAtom(environmentId));
export const useCanSet = (environmentId: EnvironmentId) =>
  useAtomValue(commands.set.permissionAtom(environmentId));
export const useCanSuspend = (environmentId: EnvironmentId) =>
  useAtomValue(commands.suspend.permissionAtom(environmentId));
