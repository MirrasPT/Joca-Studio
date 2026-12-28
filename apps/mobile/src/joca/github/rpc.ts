import {
  createJocaGithubCommands,
  JOCA_GITHUB_TIMEOUT_MS,
} from "@t3tools/client-runtime/state/joca-github";
import { useAtomValue } from "@effect/atom-react";
import type {
  EnvironmentId,
  JocaGithubAccountInput,
  ProjectId,
  ServerSettingsPatch,
} from "@t3tools/contracts";

import { connectionAtomRuntime } from "../../connection/runtime";
import { serverEnvironment } from "../../state/server";
import { correr } from "../avisos/rpc";

const commands = createJocaGithubCommands(connectionAtomRuntime);

export const readGithub = (environmentId: EnvironmentId) =>
  correr(commands.overview, environmentId, {}, JOCA_GITHUB_TIMEOUT_MS);
export const changeGithubAccount = (environmentId: EnvironmentId, input: JocaGithubAccountInput) =>
  correr(commands.account, environmentId, input, JOCA_GITHUB_TIMEOUT_MS);
export const readGithubProject = (environmentId: EnvironmentId, projectId: ProjectId) =>
  correr(commands.status, environmentId, { projectId }, JOCA_GITHUB_TIMEOUT_MS);
export const saveGithubSettings = (environmentId: EnvironmentId, patch: ServerSettingsPatch) =>
  correr(serverEnvironment.updateSettings, environmentId, { patch });

export const useCanChangeGithubAccount = (environmentId: EnvironmentId) =>
  useAtomValue(commands.account.permissionAtom(environmentId));
export const useCanSaveGithubSettings = (environmentId: EnvironmentId) =>
  useAtomValue(serverEnvironment.updateSettings.permissionAtom(environmentId));
