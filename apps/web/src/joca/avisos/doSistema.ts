// Os avisos do sistema desta máquina. Na app de computador levam botões e respondem sem abrir a janela;
// num browser só o clique. Um aviso respondido noutro aparelho sai daqui.
import {
  type AvisosDasMaquinas,
  maquinaDoAviso,
} from "@t3tools/client-runtime/state/joca-notificacoes";
import type { EnvironmentId, JocaNotice } from "@t3tools/contracts";
import {
  avisosPorFechar,
  avisosUltrapassados,
  botoesDoAviso,
  corpoNoSistema,
  DECISOES_DO_BOTAO,
  eBotaoDoAviso,
  idDaNotificacao,
  lerIdDaNotificacao,
  NO_AVISO_DO_SISTEMA,
  pedidoDoAviso,
} from "@t3tools/shared/jocaAvisos";
import { getMessages, msg } from "gt-react";

import { appAtomRegistry } from "../../rpc/atomRegistry";
import { avisarSeFalhou, avisosDeTodasAtom, decidirAviso } from "../assistente/avisos/rpc";
import { rotuloDoBotao } from "./botoes";
import { ponteDosAvisos } from "./ponte";
import { podeTocar } from "./toque";

// Both by `idDaNotificacao`: two machines can hold the same id.
const noBrowser = new Map<string, Notification>();
/** Name to the request it showed. */
const mostrados = new Map<string, string>();
let ultimo: AvisosDasMaquinas | null = null;

const nomeDe = (aviso: JocaNotice) => idDaNotificacao(maquinaDoAviso(aviso), aviso.id);
const oAviso = (nome: string, avisos: AvisosDasMaquinas | null) =>
  avisos?.todos.find((aviso) => nomeDe(aviso) === nome);

const esperaResposta = (aviso: JocaNotice) => aviso.kind !== "done";

/** Já está a olhar para o chat de que o aviso fala. */
function aVerOChat(aviso: JocaNotice): boolean {
  return (
    aviso.kind === "done" &&
    aviso.target !== undefined &&
    document.hasFocus() &&
    window.location.href.includes(aviso.target.threadId)
  );
}

export async function mostrarAviso(
  aviso: JocaNotice,
  abrir: (nome: string) => void,
  /** Put before the title when the answer given on it did not get through. */
  falha?: string,
) {
  if (aVerOChat(aviso)) return;
  const nome = nomeDe(aviso);
  mostrados.set(nome, pedidoDoAviso(aviso));
  const silent = !podeTocar(aviso.kind === "alarm");
  const ponte = ponteDosAvisos();
  if (ponte !== undefined) {
    const m = await getMessages();
    await ponte.showNotice({
      id: nome,
      seen: pedidoDoAviso(aviso),
      title: falha === undefined ? aviso.title : `${falha}: ${aviso.title}`,
      body: corpoNoSistema(aviso),
      actions: botoesDoAviso(aviso, NO_AVISO_DO_SISTEMA).map((id) => ({
        id,
        label: rotuloDoBotao(id, m),
      })),
      silent,
      stays: esperaResposta(aviso),
    });
    return;
  }
  if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
  try {
    const notificacao = new Notification(aviso.title, {
      body: corpoNoSistema(aviso),
      tag: nome,
      requireInteraction: esperaResposta(aviso),
      silent,
    });
    noBrowser.set(nome, notificacao);
    notificacao.addEventListener("click", () => {
      notificacao.close();
      noBrowser.delete(nome);
      abrir(nome);
    });
  } catch (error) {
    // Alguns browsers têm `Notification` mas recusam mostrá-la; o sino continua a contar.
    console.error("[joca-avisos] notification failed", error);
  }
}

export function fecharRespondidos(avisos: AvisosDasMaquinas): void {
  ultimo = avisos;
  const notices = avisos.todos;
  const ids = [
    ...avisosPorFechar(mostrados.keys(), { notices }),
    ...avisosUltrapassados(mostrados, { notices }),
  ];
  if (ids.length === 0) return;
  for (const id of ids) {
    mostrados.delete(id);
    noBrowser.get(id)?.close();
    noBrowser.delete(id);
  }
  void ponteDosAvisos()
    ?.closeNotices(ids)
    .catch(() => undefined);
}

/** Depois de recarregar a página, os avisos que ficaram no ecrã voltam a ser desta. */
export function retomarAvisos(avisos: ReadonlyArray<JocaNotice>): void {
  if (ponteDosAvisos() === undefined) return;
  for (const aviso of avisos) mostrados.set(nomeDe(aviso), pedidoDoAviso(aviso));
}

// A window opened by the button itself is still connecting to the notice's machine.
const ESPERA_DA_MAQUINA_MS = 30_000;
function quandoHouverAviso(nome: string): Promise<void> {
  const esta = () => oAviso(nome, appAtomRegistry.get(avisosDeTodasAtom)) !== undefined;
  if (esta()) return Promise.resolve();
  return new Promise((resolve) => {
    const pronto = () => {
      clearTimeout(timer);
      parar();
      resolve();
    };
    const timer = setTimeout(pronto, ESPERA_DA_MAQUINA_MS);
    const parar = appAtomRegistry.subscribe(avisosDeTodasAtom, () => {
      if (esta()) pronto();
    });
  });
}

export function ouvirBotoes(abrir: (nome: string) => void): () => void {
  return (
    ponteDosAvisos()?.onNoticeAction(({ id: nome, seen, action }) => {
      if (action === null || action === "chat" || !eBotaoDoAviso(action)) {
        abrir(nome);
        return;
      }
      void (async () => {
        await quandoHouverAviso(nome);
        // The machine is in the name: the answer goes there even if the list no longer has it.
        const { maquina, id } = lerIdDaNotificacao(nome);
        const [m, resultado] = await Promise.all([
          getMessages(),
          decidirAviso(
            { id, seen, ...DECISOES_DO_BOTAO[action] },
            maquina as EnvironmentId | undefined,
          ),
        ]);
        const titulo = m(msg("Couldn't decide this notice"));
        avisarSeFalhou(titulo, resultado);
        if (resultado._tag === "Success") return;
        // The system took the notice off with the click: still waiting, it goes back.
        const aberto = oAviso(nome, ultimo);
        if (aberto?.status === "open") await mostrarAviso(aberto, abrir, titulo);
        else if (ultimo === null) abrir(nome);
      })().catch((error: unknown) => console.error("[joca-avisos] button failed", error));
    }) ?? (() => {})
  );
}
