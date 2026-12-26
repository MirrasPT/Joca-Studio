// Joca Studio — frente «barra» (A7): estado pequeno da barra por pastas, fora do `Sidebar.tsx`.
// Dois pedaços: o diálogo de projeto aberto (criar ou editar) e o chat «armado» para apagar
// (o 1.º clique arma, o 2.º apaga). Vive aqui para o `Sidebar.tsx` do T3 só ganhar chamadas,
// e para armar um chat não voltar a desenhar a barra inteira.

import type { ScopedThreadRef } from "@t3tools/contracts";
import { useSyncExternalStore } from "react";

import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";
import { asksAboutAudios } from "../audio/apagarChat";

export type JocaProjectDialog =
  | { readonly kind: "create"; readonly id: number }
  | { readonly kind: "edit"; readonly id: number; readonly group: SidebarProjectSnapshot }
  | null;

/** Tempo que o «Apagar?» espera pelo 2.º clique antes de desarmar sozinho. */
const QUICK_DELETE_ARM_MS = 4000;

type DeleteThread = (threadRef: ScopedThreadRef) => Promise<void>;
type ArchiveThread = (threadRef: ScopedThreadRef) => Promise<void>;

let projectDialog: JocaProjectDialog = null;
// Each opening gets a new id, so the dialog starts from the project as it is now.
let projectDialogSeq = 0;
let armedThreadKey: string | null = null;
let disarmTimer: ReturnType<typeof setTimeout> | null = null;
let deleteThread: DeleteThread | null = null;
let archiveThread: ArchiveThread | null = null;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function openJocaCreateProject() {
  projectDialog = { kind: "create", id: ++projectDialogSeq };
  emit();
}

export function openJocaEditProject(group: SidebarProjectSnapshot) {
  projectDialog = { kind: "edit", id: ++projectDialogSeq, group };
  emit();
}

export function closeJocaProjectDialog() {
  projectDialog = null;
  emit();
}

export function useJocaProjectDialog(): JocaProjectDialog {
  return useSyncExternalStore(subscribe, () => projectDialog);
}

/** O host da barra regista aqui o apagar do T3 (`useThreadActions().deleteThread`). */
export function setJocaDeleteThread(fn: DeleteThread | null) {
  deleteThread = fn;
  emit();
}

/** D-PAINEL: o host da barra regista aqui o arquivar do T3 (`useThreadActions().archiveThread`). */
export function setJocaArchiveThread(fn: ArchiveThread | null) {
  archiveThread = fn;
  emit();
}

export function useJocaArchiveThread(): ArchiveThread | null {
  return useSyncExternalStore(subscribe, () => archiveThread);
}

export function useJocaCanQuickDelete(): boolean {
  return useSyncExternalStore(subscribe, () => deleteThread !== null);
}

export function disarmJocaQuickDelete() {
  if (disarmTimer !== null) clearTimeout(disarmTimer);
  disarmTimer = null;
  if (armedThreadKey === null) return;
  armedThreadKey = null;
  emit();
}

/** 1.º clique: só um chat armado de cada vez; desarma sozinho passado `QUICK_DELETE_ARM_MS`. */
export function armJocaQuickDelete(threadKey: string, threadRef: ScopedThreadRef) {
  if (asksAboutAudios(threadRef)) return void deleteThread?.(threadRef);
  if (disarmTimer !== null) clearTimeout(disarmTimer);
  armedThreadKey = threadKey;
  disarmTimer = setTimeout(disarmJocaQuickDelete, QUICK_DELETE_ARM_MS);
  emit();
}

export function useJocaQuickDeleteArmed(threadKey: string): boolean {
  return useSyncExternalStore(subscribe, () => armedThreadKey === threadKey);
}

/** 2.º clique: só apaga o chat que está armado; um clique atrasado noutro não apaga nada. */
export async function confirmJocaQuickDelete(threadKey: string, threadRef: ScopedThreadRef) {
  if (armedThreadKey !== threadKey || deleteThread === null) return;
  disarmJocaQuickDelete();
  await deleteThread(threadRef);
}

export type SeparadorDaBarra = "chats" | "assistentes";

const SEPARADOR_KEY = "joca.barra.separador";
let separador: SeparadorDaBarra | null = null;

function lerSeparador(): SeparadorDaBarra {
  if (separador === null) {
    separador = lerGuardado(SEPARADOR_KEY) === "assistentes" ? "assistentes" : "chats";
  }
  return separador;
}

/** The tab stays as it was left on this device; the first time it is Chats. */
export function escolherSeparador(escolhido: SeparadorDaBarra) {
  separador = escolhido;
  guardar(SEPARADOR_KEY, escolhido);
  emit();
}

export function useSeparadorDaBarra(): SeparadorDaBarra {
  return useSyncExternalStore(subscribe, lerSeparador);
}

export type GrupoDasRotinas = "fechado" | "aberto" | "escondido";

const GRUPO_ROTINAS_KEY = "joca.barra.grupoRotinas";
let grupoDasRotinas: GrupoDasRotinas | null = null;

function lerGrupoDasRotinas(): GrupoDasRotinas {
  if (grupoDasRotinas === null) {
    const guardado = lerGuardado(GRUPO_ROTINAS_KEY);
    grupoDasRotinas = guardado === "aberto" || guardado === "escondido" ? guardado : "fechado";
  }
  return grupoDasRotinas;
}

/** Closed until opened. Hidden for good only from the sidebar's options, which bring it back. */
export function mudarGrupoDasRotinas(estado: GrupoDasRotinas) {
  grupoDasRotinas = estado;
  guardar(GRUPO_ROTINAS_KEY, estado);
  emit();
}

export function useGrupoDasRotinas(): GrupoDasRotinas {
  return useSyncExternalStore(subscribe, lerGrupoDasRotinas);
}

function lerGuardado(key: string): string | null {
  try {
    return globalThis.localStorage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function guardar(key: string, valor: string) {
  try {
    globalThis.localStorage?.setItem(key, valor);
  } catch (error) {
    // The choice still holds for this session; only the memory of it is lost.
    console.warn("[joca] could not save the sidebar choice", error);
  }
}

const ULTIMO_ASSISTENTE_KEY = "joca.barra.ultimo-assistente";

/** The assistant's chat opened last on this device, as a scoped thread key. */
export const lerUltimoAssistente = () => lerGuardado(ULTIMO_ASSISTENTE_KEY);
export const guardarUltimoAssistente = (chat: string) => guardar(ULTIMO_ASSISTENTE_KEY, chat);
