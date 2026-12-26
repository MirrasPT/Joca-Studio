// Joca Studio — NOTIFICACOES: a lista do sino na web. Os avisos do JOCA da casa e os fios de todos os
// ambientes ligados, com as mesmas exclusões das notificações dos fios (escondidos por etiqueta, tarefas
// mostradas debaixo do pai, rotinas do JOCA, que já chegam como avisos).
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  juntarNotificacoes,
  paraMarcarComoLidas,
} from "@t3tools/client-runtime/state/joca-notificacoes";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import { isShownUnderParent } from "@t3tools/client-runtime/state/threads";
import type { EnvironmentId } from "@t3tools/contracts";

import { resolveThreadLastVisitedAt } from "../../components/Sidebar.logic";
import { useMarkThreadVisited } from "../../hooks/useThreadActions";
import { useNowMinute } from "../../hooks/useNowMinute";
import {
  useDelegatedUnderParent,
  useHiddenThreadKeys,
  useQuietThreadShells,
} from "../../state/entities";
import { useUiStateStore } from "../../uiStateStore";
import { idDoProjetoDoJoca } from "../assistente/avisos/notificacoes";
import { marcarVistos, useAvisosDoJoca } from "../assistente/avisos/rpc";

export function useNotificacoes() {
  const avisos = useAvisosDoJoca();
  const shells = useQuietThreadShells();
  const escondidos = useHiddenThreadKeys();
  const debaixoDoPai = useDelegatedUnderParent();
  const visitasLocais = useUiStateStore((state) => state.threadLastVisitedAtById);
  const agora = Date.parse(`${useNowMinute()}:00Z`);
  const reconhecer = useMarkThreadVisited();

  const projetoDoJoca = new Map<EnvironmentId, string | null>();
  const eRotinaDoJoca = (environmentId: EnvironmentId, projectId: string) => {
    if (!projetoDoJoca.has(environmentId)) {
      projetoDoJoca.set(environmentId, idDoProjetoDoJoca(environmentId));
    }
    return projetoDoJoca.get(environmentId) === projectId;
  };
  const fios = shells.flatMap((shell) => {
    const ref = scopeThreadRef(shell.environmentId, shell.id);
    if (escondidos.has(threadKey(ref))) return [];
    if (isShownUnderParent(ref, shell.lineage, debaixoDoPai)) return [];
    if (shell.source.createdBy === "system" && eRotinaDoJoca(shell.environmentId, shell.projectId))
      return [];
    const lastVisitedAt = resolveThreadLastVisitedAt(
      shell.lastVisitedAt,
      visitasLocais?.[scopedThreadKey(ref)],
    );
    return [{ ...shell, lastVisitedAt: lastVisitedAt ?? null }];
  });
  const entradas = juntarNotificacoes({
    avisos: avisos.data?.notices ?? [],
    fios,
    agora,
  });

  const marcarTudoComoLido = () => {
    const { avisos: porMarcar, fios: lidos } = paraMarcarComoLidas(entradas);
    const agoraIso = new Date().toISOString();
    for (const fio of lidos) reconhecer(scopeThreadRef(fio.environmentId, fio.id), agoraIso);
    if (porMarcar.length === 0) return;
    void marcarVistos(porMarcar).then((resultado) => {
      if (resultado._tag === "Failure") {
        console.error("[joca-notificacoes] noticesMarkSeen failed", resultado.error);
      }
    });
  };

  /** O fio de um aviso, arquivado incluído; `undefined` se já não existe nesta app. */
  const fioDoAviso = (environmentId: EnvironmentId, threadId: string) =>
    shells.find((shell) => shell.environmentId === environmentId && shell.id === threadId);

  return { entradas, agora, erroDosAvisos: avisos.error, marcarTudoComoLido, fioDoAviso };
}
