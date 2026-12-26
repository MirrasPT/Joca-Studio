// Joca Studio — NOTIFICACOES: a lista do sino no telemóvel, com a mesma lógica da web
// (`@t3tools/client-runtime/state/joca-notificacoes`). Fios escondidos por etiqueta, tarefas debaixo do pai e
// rotinas do JOCA (que chegam como avisos) ficam de fora.
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  juntarNotificacoes,
  paraMarcarComoLidas,
} from "@t3tools/client-runtime/state/joca-notificacoes";
import { useAtomValue } from "@effect/atom-react";
import { minuteTick } from "@t3tools/client-runtime/clock";
import { projetosDoJoca as lerProjetosDoJoca } from "@t3tools/client-runtime/state/joca-casa";
import { isShownUnderParent } from "@t3tools/client-runtime/state/threads";
import type { ServerConfig } from "@t3tools/contracts";
import { useSyncExternalStore } from "react";

import { useDelegatedUnderParent, useProjects, useVisibleThreadShells } from "../../state/entities";
import { environmentServerConfigsAtom } from "../../state/server";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  marcarVistosNasMaquinas,
  useAmbienteDoJoca,
  useAvisosDeTodas,
  useAvisosDoJoca,
} from "../avisos/rpc";

export function useNotificacoes() {
  const ambiente = useAmbienteDoJoca();
  const casa = useAvisosDoJoca(ambiente);
  const avisos = useAvisosDeTodas();
  const shells = useVisibleThreadShells();
  const debaixoDoPai = useDelegatedUnderParent();
  const configs: ReadonlyMap<
    string,
    Pick<ServerConfig, "jocaWorkspaceRoot" | "jocaAssistantProjectIds">
  > = useAtomValue(environmentServerConfigsAtom);
  const projetosDoJoca = new Set(
    lerProjetosDoJoca(useProjects(), (id) => configs.get(id)).map(
      (projeto) => `${projeto.environmentId}:${projeto.id}`,
    ),
  );
  const minuto = useSyncExternalStore(minuteTick.subscribe, minuteTick.getSnapshot);
  const agora = Date.parse(`${minuto}:00Z`);
  const visitar = useAtomCommand(threadEnvironment.visit, { reportFailure: false });

  const fios = shells.filter(
    (shell) =>
      !isShownUnderParent(
        scopeThreadRef(shell.environmentId, shell.id),
        shell.lineage,
        debaixoDoPai,
      ) &&
      !(
        shell.source.createdBy === "system" &&
        projetosDoJoca.has(`${shell.environmentId}:${shell.projectId}`)
      ),
  );
  const entradas = juntarNotificacoes({ avisos: avisos?.notices ?? [], fios, agora });

  const marcarTudoComoLido = () => {
    const { avisos: porMarcar, fios: lidos } = paraMarcarComoLidas(entradas);
    const visitedAt = new Date().toISOString();
    for (const fio of lidos) {
      void visitar({ environmentId: fio.environmentId, input: { threadId: fio.id, visitedAt } });
    }
    if (porMarcar.length === 0) return;
    void marcarVistosNasMaquinas(porMarcar, ambiente).then((resultado) => {
      if (resultado._tag === "Failure") {
        console.warn("[joca-notificacoes] noticesMarkSeen failed", resultado.error);
      }
    });
  };

  /** O fio de um aviso, arquivado incluído; `undefined` se já não existe nesta app. */
  const fioDoAviso = (environmentId: string, threadId: string) =>
    shells.find((shell) => shell.environmentId === environmentId && shell.id === threadId);

  return { entradas, agora, ambiente, erroDosAvisos: casa.error, marcarTudoComoLido, fioDoAviso };
}
