// Joca Studio (ROT): o servidor é o único que cria os avisos dos chats. Esta janela só os mostra, com
// o som, o aviso na app, a notificação e o contador que a pessoa já tinha escolhido no T3.
import { subagentRequest } from "@t3tools/client-runtime/state/threads";
import {
  type EnvironmentId,
  isListedThreadLineage,
  type JocaNotice,
  type OrchestrationV2ThreadShell,
  type ThreadId,
} from "@t3tools/contracts";
import { subagentUserWait } from "@t3tools/shared/agentAwareness";
import {
  avisosPorFechar,
  avisosPorMostrar,
  chaveDoAviso,
  idDaNotificacao,
} from "@t3tools/shared/jocaAvisos";
import type { AtomRegistry } from "effect/reactivity";
import * as Schema from "effect/Schema";

import { getLocalStorageItem, setLocalStorageItem } from "../../hooks/useLocalStorage";
import { chatCalado } from "./calados";
import { avisosDosChatsAtom, servidoresQueAvisamAtom } from "./chatsFontes";

/** A chat's notice waits this long, and this many at once, for the window to have its chat. */
const ESPERA_DO_CHAT_MS = 10 * 60_000;
const MAXIMO_A_ESPERA = 50;
// The requests this computer already showed: one still open when the window opens calls once.
const MOSTRADOS = "joca:avisos-chats-mostrados";
const Mostrados = Schema.Array(Schema.String);
const MAXIMO_DE_MOSTRADOS = 300;

/** What a server's notices cover: not a guest's message, nor what only this window hears of. */
export function avisaOServidor(
  registry: AtomRegistry.AtomRegistry,
  environmentId: EnvironmentId,
  chat: { readonly status: string; readonly semServidor: boolean },
): boolean {
  return (
    registry.get(servidoresQueAvisamAtom).has(environmentId) &&
    chat.status !== "request" &&
    !chat.semServidor
  );
}

/**
 * The chats flagged for a child's wait the server will not tell of: a question a child leaves to
 * its parent, a side chat's card, or a task a linked machine runs. Decided by the request, as the
 * server does: the chat above never says it itself.
 */
export function chatsSemAvisoDoServidor(
  environmentId: EnvironmentId,
  threads: ReadonlyArray<OrchestrationV2ThreadShell>,
  ligadas: ReadonlyArray<{
    readonly threads: ReadonlyArray<OrchestrationV2ThreadShell>;
    readonly pedidos: ReadonlyMap<ThreadId, unknown>;
  }>,
): ReadonlySet<ThreadId> {
  const porId = new Map(threads.map((thread) => [thread.id, thread]));
  const chats = new Set<ThreadId>();
  // Every chat up the chain is flagged by the same wait.
  const marcar = (primeiro: ThreadId | null) => {
    for (let id = primeiro; id !== null && !chats.has(id);) {
      chats.add(id);
      const thread = porId.get(id);
      id =
        thread === undefined || isListedThreadLineage(thread.lineage)
          ? null
          : thread.lineage.parentThreadId;
    }
  };
  for (const thread of threads) {
    if (subagentUserWait(thread) !== null) continue;
    const cartaoAoLado =
      thread.lineage.sideChat === true &&
      thread.pendingRuntimeRequest !== null &&
      thread.pendingRuntimeRequest.kind !== "auth_refresh";
    if (cartaoAoLado || subagentRequest(thread) !== null) marcar(thread.lineage.parentThreadId);
  }
  for (const ligada of ligadas) {
    for (const thread of ligada.threads) {
      const de = thread.delegatedFrom;
      if (de?.environmentId !== environmentId) continue;
      if (subagentRequest(thread) !== null || ligada.pedidos.has(thread.id)) marcar(de.threadId);
    }
  }
  return chats;
}

/**
 * Shows each of the servers' chat notices once, and takes it off when it closes. `mostrar` says
 * false while the window does not have the chat yet: the notice is then tried again (`rever`).
 */
export function seguirAvisosDosChats(
  registry: AtomRegistry.AtomRegistry,
  soQuandoPreciso: () => boolean,
  mostrar: (environmentId: EnvironmentId, threadId: ThreadId, aviso: JocaNotice) => boolean,
  fechar: (chave: string) => void,
): { readonly rever: () => void; readonly parar: () => void } {
  const desde = new Date().toISOString();
  // Only what still waits is kept between starts; finished turns must not push it out of the list.
  const guardados = new Set(getLocalStorageItem(MOSTRADOS, Mostrados) ?? []);
  const chamados = new Set(guardados);
  // Both by `idDaNotificacao`: a chat's notice holds one request.
  const noEcra = new Map<string, string>();
  const aEspera = new Map<string, number>();
  const rever = () => {
    const avisos = registry.get(avisosDosChatsAtom);
    if (avisos === null) return;
    // Answered or read on another device: off this one too.
    for (const nome of avisosPorFechar(noEcra.keys(), { notices: avisos })) {
      fechar(noEcra.get(nome)!);
      noEcra.delete(nome);
    }
    for (const nome of avisosPorFechar(aEspera.keys(), { notices: avisos })) aEspera.delete(nome);
    // Only when needed keeps a finished turn off the phone and silent here; its toast still shows,
    // unless it is muted or the hours are quiet.
    const notices = avisos.map((aviso) =>
      aviso.kind === "done" &&
      soQuandoPreciso() &&
      !chatCalado(aviso.projectId, true, aviso.assistantId)
        ? { ...aviso, quiet: false }
        : aviso,
    );
    const novos = avisosPorMostrar(chamados, { notices }, desde, {
      osQueEsperam: true,
      aparelho: "computer",
    });
    for (const aviso of novos) {
      if (aviso.target === undefined) continue;
      const nome = idDaNotificacao(aviso.maquina, aviso.id);
      const chave = chaveDoAviso(aviso);
      if (mostrar(aviso.maquina, aviso.target.threadId, aviso)) {
        noEcra.set(nome, chave);
      } else {
        const desdeQuando = aEspera.get(nome) ?? Date.now();
        aEspera.set(nome, desdeQuando);
        if (Date.now() - desdeQuando < ESPERA_DO_CHAT_MS && aEspera.size <= MAXIMO_A_ESPERA) {
          continue;
        }
      }
      aEspera.delete(nome);
      chamados.add(chave);
      if (aviso.kind === "needsYou") {
        guardados.add(chave);
        setLocalStorageItem(MOSTRADOS, [...guardados].slice(-MAXIMO_DE_MOSTRADOS), Mostrados);
      }
    }
  };
  const parar = registry.subscribe(avisosDosChatsAtom, rever, { immediate: true });
  return { rever, parar };
}
