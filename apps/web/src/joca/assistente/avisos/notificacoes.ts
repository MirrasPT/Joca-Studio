// Joca Studio — ROT: notificações do sistema para os avisos, só na janela principal. Mostra os avisos
// novos de todas as máquinas ligadas depois do arranque, fora do silêncio e com a permissão já dada (o T3
// pede-a); o clique traz a janela e abre o diálogo ou o fio.
import {
  avisoSoComDecisao,
  type AvisosDasMaquinas,
} from "@t3tools/client-runtime/state/joca-notificacoes";
import type { EnvironmentId, JocaNotice } from "@t3tools/contracts";
import { avisosPorMostrar, chaveDoAviso, idDaNotificacao } from "@t3tools/shared/jocaAvisos";
import * as Schema from "effect/Schema";

import { getLocalStorageItem, setLocalStorageItem } from "../../../hooks/useLocalStorage";
import { appAtomRegistry } from "../../../rpc/atomRegistry";
import { readProjects } from "../../../state/entities";
import { environmentServerConfigsAtom } from "../../../state/server";
import {
  fecharRespondidos,
  mostrarAviso,
  ouvirBotoes,
  retomarAvisos,
} from "../../avisos/doSistema";
import { projetoDoJoca } from "../chat";
import { abrirDialogoAvisos } from "./estado";
import { avisosDeTodasAtom } from "./rpc";

function raizDoJoca(environmentId: EnvironmentId | null): string | null {
  if (environmentId === null) return null;
  return (
    appAtomRegistry.get(environmentServerConfigsAtom).get(environmentId)?.jocaWorkspaceRoot ?? null
  );
}

/** O projeto do JOCA neste ambiente (só o do computador local tem `jocaWorkspaceRoot`). */
export function idDoProjetoDoJoca(environmentId: EnvironmentId): string | null {
  return projetoDoJoca(readProjects(), environmentId, raizDoJoca(environmentId))?.id ?? null;
}

// JOCA-V2: quem abre um fio a partir do clique (a janela principal regista-se; sem ela, abre os avisos).
type AbrirFio = (alvo: {
  readonly environmentId: EnvironmentId | null;
  readonly threadId: string;
}) => void;
let abrirFio: AbrirFio | null = null;
export function registarAbrirFio(f: AbrirFio): () => void {
  abrirFio = f;
  return () => {
    if (abrirFio === f) abrirFio = null;
  };
}

/** JOCA-V2: o JOCA a falar no chat dele (aviso «JOCA» com alvo) não interrompe quem já está na janela. */
const eFalaDoJoca = (notice: JocaNotice) => notice.title === "JOCA" && notice.target !== undefined;

function abrirAviso(notice: JocaNotice | undefined): void {
  window.focus();
  void window.desktopBridge?.revealWindow().catch(() => undefined);
  // JOCA-V2: um aviso com fio abre esse fio (o do JOCA, quando é o JOCA a falar). O que se decide no
  // cartão, como um pagamento, abre o cartão.
  if (notice?.target !== undefined && abrirFio !== null && !avisoSoComDecisao(notice)) {
    abrirFio({ environmentId: notice.target.environmentId, threadId: notice.target.threadId });
    return;
  }
  abrirDialogoAvisos("avisos");
}

// O que já se mostrou nesta máquina, para um aviso por responder não voltar a cada arranque.
const MOSTRADOS = "joca:avisos-mostrados";
const Mostrados = Schema.Array(Schema.String);
const MAXIMO_DE_MOSTRADOS = 300;

export function startAvisosDoJoca(): () => void {
  const desde = new Date().toISOString();
  const vistos = new Set(getLocalStorageItem(MOSTRADOS, Mostrados) ?? []);
  let ultimo: AvisosDasMaquinas | null = null;
  const abrir = (nome: string) =>
    abrirAviso(ultimo?.todos.find((aviso) => idDaNotificacao(aviso.maquina, aviso.id) === nome));
  const pararBotoes = ouvirBotoes(abrir);
  const retomadas = new Set<EnvironmentId>();

  const parar = appAtomRegistry.subscribe(
    avisosDeTodasAtom,
    (todos) => {
      if (todos === null) return;
      ultimo = todos;
      // After a reload, what each machine has on screen is this window's again.
      const novas = todos.todos.filter((aviso) => !retomadas.has(aviso.maquina));
      retomarAvisos(novas);
      for (const aviso of novas) retomadas.add(aviso.maquina);
      fecharRespondidos(todos);
      const novos = avisosPorMostrar(vistos, todos, desde, {
        osQueEsperam: true,
        aparelho: "computer",
      });
      for (const notice of novos) {
        vistos.add(chaveDoAviso(notice));
        // A chat's notice rings in ThreadNotificationCoordinator, under the chats' own settings.
        if (notice.source.chat === true) continue;
        if (eFalaDoJoca(notice) && document.hasFocus()) continue;
        void mostrarAviso(notice, abrir).catch((error: unknown) =>
          console.error("[joca-avisos] notification failed", error),
        );
      }
      if (novos.length > 0) {
        setLocalStorageItem(MOSTRADOS, [...vistos].slice(-MAXIMO_DE_MOSTRADOS), Mostrados);
      }
    },
    { immediate: true },
  );

  return () => {
    parar();
    pararBotoes();
  };
}
