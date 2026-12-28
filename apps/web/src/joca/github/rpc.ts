import {
  createGithubMachinesAtom,
  createJocaGithubCommands,
  JOCA_GITHUB_TIMEOUT_MS,
} from "@t3tools/client-runtime/state/joca-github";
import { createPersonSettingsPut } from "@t3tools/client-runtime/state/joca-pessoa-comandos";
import { useAtomValue } from "@effect/atom-react";
import type {
  EnvironmentId,
  JocaGithubAccountInput,
  JocaGithubTrustInput,
  JocaPersonEntries,
  ProjectId,
} from "@t3tools/contracts";

import { environmentCatalog } from "../../connection/catalog";
import { connectionAtomRuntime } from "../../connection/runtime";
import { serverEnvironment } from "../../state/server";
import { correrEm } from "../assistente/avisos/rpc";

const commands = createJocaGithubCommands(connectionAtomRuntime);
const putCommand = createPersonSettingsPut(connectionAtomRuntime);
const machinesAtom = createGithubMachinesAtom(environmentCatalog, serverEnvironment);

export const readGithub = (environmentId: EnvironmentId) =>
  correrEm(environmentId, commands.overview, {}, JOCA_GITHUB_TIMEOUT_MS);
export const changeGithubAccount = (environmentId: EnvironmentId, input: JocaGithubAccountInput) =>
  correrEm(environmentId, commands.account, input, JOCA_GITHUB_TIMEOUT_MS);

export const readGithubProject = (environmentId: EnvironmentId, projectId: ProjectId) =>
  correrEm(environmentId, commands.status, { projectId }, JOCA_GITHUB_TIMEOUT_MS);
/** Saves on the machine shown; the person's settings carry it to the others from there. */
export const saveMainBranches = (environmentId: EnvironmentId, entries: JocaPersonEntries) =>
  correrEm(environmentId, putCommand, { entries });
export const useGithubMachines = () => useAtomValue(machinesAtom);

export const changeTrustedPush = (environmentId: EnvironmentId, input: JocaGithubTrustInput) =>
  correrEm(environmentId, commands.trust, input, JOCA_GITHUB_TIMEOUT_MS);
export const useCanChangeTrustedPushes = (environmentId: EnvironmentId) =>
  useAtomValue(commands.trust.permissionAtom(environmentId));

export const useCanChangeGithubAccount = (environmentId: EnvironmentId) =>
  useAtomValue(commands.account.permissionAtom(environmentId));
