import type { AssistantId, ProjectId } from "@t3tools/contracts";
import { avisoCalado, fusoDaPessoa } from "@t3tools/shared/jocaSilencio";

import { appAtomRegistry } from "../../rpc/atomRegistry";
import { localEnvironmentIdAtom } from "../../state/primaryEnvironment";
import { environmentServerConfigsAtom } from "../../state/server";
import { ambienteDoJocaAtom } from "../assistente/casa";
import { personSync } from "../definicoes/pessoa";

/** As horas de silêncio e os projetos calados também valem para os chats, que não passam pelo JOCA. */
export function chatCalado(
  projectId: ProjectId | undefined,
  acabou: boolean,
  assistantId?: AssistantId,
): boolean {
  const maquina =
    appAtomRegistry.get(ambienteDoJocaAtom) ?? appAtomRegistry.get(localEnvironmentIdAtom);
  const settings =
    maquina === null
      ? undefined
      : appAtomRegistry.get(environmentServerConfigsAtom).get(maquina)?.settings;
  if (settings === undefined) return false;
  return avisoCalado(
    { kind: acabou ? "done" : "needsYou", projectId, assistantId },
    { ...settings, ...personSync.settings() },
    new Date(),
    fusoDaPessoa(),
  );
}
