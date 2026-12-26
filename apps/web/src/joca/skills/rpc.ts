import { createProviderWorkspaceSnapshotRefreshAtomFamily } from "@t3tools/client-runtime/providerSkills";
import {
  createFolderSkillScanAtomFamily,
  createJocaSkillsCommands,
  createSkillSwitch,
  JOCA_SKILLS_TIMEOUT_MS,
} from "@t3tools/client-runtime/state/joca-skills";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type {
  EnvironmentId,
  JocaSkillAskInput,
  JocaSkillGoBackInput,
  JocaSkillInstallInput,
  JocaSkillRemoveInput,
  JocaSkillsExplainInput,
  JocaSkillSource,
} from "@t3tools/contracts";

import { connectionAtomRuntime } from "../../connection/runtime";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { serverEnvironment } from "../../state/server";
import { correrEm, type Resultado } from "../assistente/avisos/rpc";

const skillsCommands = createJocaSkillsCommands(connectionAtomRuntime);

/** True while the agents are still looking for the skills of this folder; reading it asks them to. */
export const aLerSkillsDaPasta = createFolderSkillScanAtomFamily({
  providers: serverEnvironment.providersValueAtom,
  scan: createProviderWorkspaceSnapshotRefreshAtomFamily({
    providers: serverEnvironment.providersValueAtom,
    refreshProviders: serverEnvironment.refreshProviders,
  }),
});

/** The agents list their skills again, so the change shows everywhere they are picked. */
const eAtualiza = async <A>(
  environmentId: EnvironmentId,
  pedido: Promise<Resultado<A>>,
): Promise<Resultado<A>> => {
  const resultado = await pedido;
  if (resultado._tag === "Success") {
    void runAtomCommand(
      appAtomRegistry,
      serverEnvironment.refreshProviders,
      { environmentId, input: {} },
      { reportFailure: false },
    );
  }
  return resultado;
};

export const lerSkillsDaApp = (environmentId: EnvironmentId) =>
  correrEm(environmentId, skillsCommands.read, {});
export const verSkill = (environmentId: EnvironmentId, source: JocaSkillSource) =>
  correrEm(environmentId, skillsCommands.preview, { source }, JOCA_SKILLS_TIMEOUT_MS);
export const instalarSkill = (environmentId: EnvironmentId, input: JocaSkillInstallInput) =>
  eAtualiza(environmentId, correrEm(environmentId, skillsCommands.install, input));
export const apagarSkill = (environmentId: EnvironmentId, input: JocaSkillRemoveInput) =>
  eAtualiza(environmentId, correrEm(environmentId, skillsCommands.remove, input));
export const explicarSkills = (environmentId: EnvironmentId, input: JocaSkillsExplainInput) =>
  correrEm(environmentId, skillsCommands.explain, input, JOCA_SKILLS_TIMEOUT_MS);
export const pedirSkill = (environmentId: EnvironmentId, input: JocaSkillAskInput) =>
  correrEm(environmentId, skillsCommands.ask, input);
export const voltarSkill = (environmentId: EnvironmentId, input: JocaSkillGoBackInput) =>
  eAtualiza(environmentId, correrEm(environmentId, skillsCommands.goBack, input));

const NENHUMA: ReadonlyArray<string> = [];
const interruptores = new Map<EnvironmentId, ReturnType<typeof interruptorDe>>();
const interruptorDe = (environmentId: EnvironmentId) =>
  createSkillSwitch({
    current: () =>
      appAtomRegistry.get(serverEnvironment.settingsValueAtom(environmentId))?.disabledSkills ??
      NENHUMA,
    save: (disabledSkills) =>
      correrEm(environmentId, serverEnvironment.updateSettings, {
        patch: { disabledSkills: [...disabledSkills] },
      }),
  });
export const ligarSkill = (environmentId: EnvironmentId, name: string, on: boolean) => {
  const interruptor = interruptores.get(environmentId) ?? interruptorDe(environmentId);
  interruptores.set(environmentId, interruptor);
  return interruptor(name, on);
};
