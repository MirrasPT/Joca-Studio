import {
  createJocaGithubCommands,
  JOCA_GITHUB_TIMEOUT_MS,
} from "@t3tools/client-runtime/state/joca-github";
import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, JocaGithubAccountInput, ProjectId } from "@t3tools/contracts";

import { connectionAtomRuntime } from "../../connection/runtime";
import { correrEm } from "../assistente/avisos/rpc";

const commands = createJocaGithubCommands(connectionAtomRuntime);

export const readGithub = (environmentId: EnvironmentId) =>
  correrEm(environmentId, commands.overview, {}, JOCA_GITHUB_TIMEOUT_MS);
export const changeGithubAccount = (environmentId: EnvironmentId, input: JocaGithubAccountInput) =>
  correrEm(environmentId, commands.account, input, JOCA_GITHUB_TIMEOUT_MS);

export const readGithubProject = (environmentId: EnvironmentId, projectId: ProjectId) =>
  correrEm(environmentId, commands.status, { projectId }, JOCA_GITHUB_TIMEOUT_MS);

export const useCanChangeGithubAccount = (environmentId: EnvironmentId) =>
  useAtomValue(commands.account.permissionAtom(environmentId));
