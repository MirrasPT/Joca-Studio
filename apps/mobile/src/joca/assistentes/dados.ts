import { useAtomValue } from "@effect/atom-react";
import {
  createJocaAssistantsAtoms,
  createJocaAssistantsListAtom,
} from "@t3tools/client-runtime/state/joca-assistentes";
import { createJocaPermissionsAtoms } from "@t3tools/client-runtime/state/joca-permissoes";
import { createEnvironmentRpcCommand } from "@t3tools/client-runtime/state/runtime";
import {
  type AssistantId,
  type EnvironmentId,
  type JocaAssistantCreateInput,
  type JocaAssistantDeleteInput,
  type JocaAssistantImageSetInput,
  type JocaAssistantSkillsSetInput,
  type JocaAssistantUpdateInput,
  WS_METHODS,
} from "@t3tools/contracts";

import { connectionAtomRuntime } from "../../connection/runtime";
import { connectedEnvironmentIdsAtom, environmentIdentitiesAtom } from "../../state/presentation";
import { correr } from "../avisos/rpc";

const assistentesAoVivo = createJocaAssistantsAtoms(connectionAtomRuntime);
const permissoesAoVivo = createJocaPermissionsAtoms(connectionAtomRuntime);

export const listaDosAssistentesAtom = createJocaAssistantsListAtom({
  identitiesAtom: environmentIdentitiesAtom,
  connectedIdsAtom: connectedEnvironmentIdsAtom,
  assistantsAtom: (environmentId) => assistentesAoVivo({ environmentId, input: {} }),
  permissionsAtom: (environmentId) => permissoesAoVivo({ environmentId, input: {} }),
});

export const useListaDosAssistentes = () => useAtomValue(listaDosAssistentesAtom);

const comando = {
  criar: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:joca:assistant-create",
    tag: WS_METHODS.jocaAssistantCreate,
  }),
  mudar: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:joca:assistant-update",
    tag: WS_METHODS.jocaAssistantUpdate,
  }),
  imagem: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:joca:assistant-image-set",
    tag: WS_METHODS.jocaAssistantImageSet,
  }),
  apagar: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:joca:assistant-delete",
    tag: WS_METHODS.jocaAssistantDelete,
  }),
  verificar: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:joca:assistant-import-retry",
    tag: WS_METHODS.jocaAssistantImportRetry,
  }),
  lerSkills: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:joca:assistant-skills-read",
    tag: WS_METHODS.jocaAssistantSkillsRead,
  }),
  mudarSkills: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:joca:assistant-skills-set",
    tag: WS_METHODS.jocaAssistantSkillsSet,
  }),
};

// Creating writes a folder, a project and a chat; deleting moves the folder away; checking copies it.
const PRAZO_LONGO_MS = 60_000;

export const criarAssistente = (environmentId: EnvironmentId, input: JocaAssistantCreateInput) =>
  correr(comando.criar, environmentId, input, PRAZO_LONGO_MS);
export const mudarAssistente = (environmentId: EnvironmentId, input: JocaAssistantUpdateInput) =>
  correr(comando.mudar, environmentId, input);
export const mudarImagem = (environmentId: EnvironmentId, input: JocaAssistantImageSetInput) =>
  correr(comando.imagem, environmentId, input);
export const apagarAssistente = (environmentId: EnvironmentId, input: JocaAssistantDeleteInput) =>
  correr(comando.apagar, environmentId, input, PRAZO_LONGO_MS);
export const verificarImportacao = (environmentId: EnvironmentId) =>
  correr(comando.verificar, environmentId, {}, PRAZO_LONGO_MS);
export const lerSkills = (environmentId: EnvironmentId, assistantId: AssistantId) =>
  correr(comando.lerSkills, environmentId, { assistantId });
export const mudarSkills = (environmentId: EnvironmentId, input: JocaAssistantSkillsSetInput) =>
  correr(comando.mudarSkills, environmentId, input);

/** The server decides; this only hides what it would refuse. */
export const usePodeGerir = (environmentId: EnvironmentId) =>
  useAtomValue(comando.criar.permissionAtom(environmentId));
