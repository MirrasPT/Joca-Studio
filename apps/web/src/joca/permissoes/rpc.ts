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
import { useMessages } from "gt-react";

import { connectionAtomRuntime } from "../../connection/runtime";
import { useEnvironmentQuery } from "../../state/query";
import { correrEm } from "../assistente/avisos/rpc";

/** One subscription per machine: the assistants' list and the chat's card read the same one. */
export const permissionsLive = createJocaPermissionsAtoms(connectionAtomRuntime);
const assistantsLive = createJocaAssistantsAtoms(connectionAtomRuntime);
const commands = createJocaPermissionCommands(connectionAtomRuntime);

export const decidePermission = (environmentId: EnvironmentId, input: JocaPermissionDecideInput) =>
  correrEm(environmentId, commands.decide, input);
export const decidePermissionByVoice = (
  environmentId: EnvironmentId,
  input: JocaPermissionVoiceInput,
) => correrEm(environmentId, commands.decideByVoice, input);
export const setPermission = (environmentId: EnvironmentId, input: JocaPermissionSetInput) =>
  correrEm(environmentId, commands.set, input);
export const removeChatPermission = (
  environmentId: EnvironmentId,
  input: JocaChatPermissionRemoveInput,
) => correrEm(environmentId, commands.removeFromChat, input);
export const setChatYolo = (environmentId: EnvironmentId, input: JocaChatYoloSetInput) =>
  correrEm(environmentId, commands.setYolo, input);
export const suspendAssistants = (environmentId: EnvironmentId, suspended: boolean) =>
  correrEm(environmentId, commands.suspend, { suspended });
export const readHistory = (environmentId: EnvironmentId, input: JocaActivityHistoryInput) =>
  correrEm(environmentId, commands.history, input);

export function usePermissions(environmentId: EnvironmentId, assistantId?: AssistantId) {
  return useEnvironmentQuery(
    permissionsLive({ environmentId, input: assistantId === undefined ? {} : { assistantId } }),
    useMessages(),
  );
}

export function useAssistants(environmentId: EnvironmentId) {
  return useEnvironmentQuery(assistantsLive({ environmentId, input: {} }), useMessages());
}

/** The server decides; these only hide what it would refuse. */
export const useCanDecide = (environmentId: EnvironmentId) =>
  useAtomValue(commands.decide.permissionAtom(environmentId));
export const useCanSet = (environmentId: EnvironmentId) =>
  useAtomValue(commands.set.permissionAtom(environmentId));
export const useCanSuspend = (environmentId: EnvironmentId) =>
  useAtomValue(commands.suspend.permissionAtom(environmentId));
