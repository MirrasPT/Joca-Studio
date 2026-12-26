// Joca Studio (M-INICIO): para onde pode ir um chat solto. Todos os ambientes ligados que oferecem a
// pasta sem projeto (`scratchWorkspaceRoot`), tenham ou não projetos (o Windows do dono não tem
// nenhum). Um chat de projeto continua a só poder ir para onde há uma cópia do projeto.
import { availableScratchWorkspaceRoot } from "@t3tools/client-runtime/operations/projects";
import type { EnvironmentConnectionPhase } from "@t3tools/client-runtime/connection";
import type { EnvironmentId, ServerConfig } from "@t3tools/contracts";

export function jocaAmbientesSoltos(
  environments: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly environmentLabel: string;
    readonly connectionState: EnvironmentConnectionPhase;
  }>,
  serverConfigs: ReadonlyMap<EnvironmentId, Pick<ServerConfig, "scratchWorkspaceRoot">>,
): Array<{ readonly environmentId: EnvironmentId; readonly environmentLabel: string }> {
  return environments.flatMap((environment) =>
    availableScratchWorkspaceRoot(
      environment.connectionState,
      serverConfigs.get(environment.environmentId),
    ) === null
      ? []
      : [
          {
            environmentId: environment.environmentId,
            environmentLabel: environment.environmentLabel,
          },
        ],
  );
}
