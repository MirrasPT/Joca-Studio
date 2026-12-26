// Joca Studio — BARRA-CHATS: arrastar um chat dentro da sua pasta muda a ordem manual (só com
// «Ordenar chats: Manual», entre chats normais da MESMA pasta). Grava a ordem do T3
// (`activeOrderKey`) pelo plano de `jocaPlanoNaPasta`; largar no compositor continua a ser contexto
// (o sensor trata disso antes de chegar aqui).

import {
  jocaChaveDoChat,
  jocaPlanoNaPasta,
  type JocaChatOrdenavel,
} from "@t3tools/client-runtime/state/joca-pastas";
import { closestCenter, type CollisionDetection, type DragEndEvent } from "@dnd-kit/core";
import { getMessages, msg } from "gt-react";
import { useSyncExternalStore } from "react";

import { toastManager } from "../../components/ui/toast";

/** What a chat drag may do: each folder's normal chats in the order shown, and who can write. */
export interface JocaArrastoDeChats {
  readonly pastas: ReadonlyArray<ReadonlyArray<JocaChatOrdenavel>>;
  /** Chat keys whose machine takes the command now (connected, server config loaded). */
  readonly gravaveis: ReadonlySet<string>;
}

export type JocaPlanoDeOrdem = ReadonlyArray<{ readonly chave: string; readonly orderKey: string }>;

/** The keys a dragged chat may land on: its own folder's normal chats. */
function vizinhosDe(arrasto: JocaArrastoDeChats, chave: string): ReadonlySet<string> | null {
  const pasta = arrasto.pastas.find((chats) =>
    chats.some((chat) => jocaChaveDoChat(chat) === chave),
  );
  return pasta === undefined ? null : new Set(pasta.map(jocaChaveDoChat));
}

let ativo: { readonly chave: string; readonly vizinhos: ReadonlySet<string> } | null = null;

/** Called in the T3 drag start; null `arrasto` (not manual, or no folders) leaves the T3 drag alone. */
export function startJocaThreadDrag(activeId: unknown, arrasto: JocaArrastoDeChats | null) {
  const chave = String(activeId);
  const vizinhos = arrasto === null ? null : vizinhosDe(arrasto, chave);
  ativo = vizinhos === null ? null : { chave, vizinhos };
  definirDestino(null);
}

/** The sensor's finish runs on drop and on cancel alike. */
export function finishJocaThreadDrag() {
  ativo = null;
  definirDestino(null);
}

/** A dragged chat only lands on a normal chat of its folder, while the pointer is over them. */
export function withJocaThreadCollision(fallback: CollisionDetection): CollisionDetection {
  return (args) => {
    const atual = ativo;
    if (atual === null || String(args.active.id) !== atual.chave) return fallback(args);
    const containers = args.droppableContainers.filter((container) =>
      atual.vizinhos.has(String(container.id)),
    );
    const rects = containers.flatMap((container) => {
      const rect = args.droppableRects.get(container.id);
      return rect ? [rect] : [];
    });
    const y = args.pointerCoordinates?.y;
    if (y === undefined || rects.length === 0) return [];
    const top = Math.min(...rects.map((rect) => rect.top));
    const bottom = Math.max(...rects.map((rect) => rect.bottom));
    if (y < top || y > bottom) return [];
    return closestCenter({ ...args, droppableContainers: containers });
  };
}

export type JocaDestinoDoArrasto = { readonly chave: string; readonly lado: "before" | "after" };

let destino: JocaDestinoDoArrasto | null = null;
const ouvintes = new Set<() => void>();

function definirDestino(seguinte: JocaDestinoDoArrasto | null) {
  if (destino?.chave === seguinte?.chave && destino?.lado === seguinte?.lado) return;
  destino = seguinte;
  for (const ouvinte of ouvintes) ouvinte();
}

/** Above or below the chat under the pointer, by where the dragged chat started (as folders do). */
function ladoDe(event: Pick<DragEndEvent, "active" | "over">): "before" | "after" | null {
  const inicio = event.active.rect.current.initial?.top;
  const alvo = event.over?.rect.top;
  if (inicio === undefined || alvo === undefined) return null;
  return inicio < alvo ? "after" : "before";
}

/** Called in the T3 drag over: where the drop line goes, or none. */
export function overJocaThread(event: Pick<DragEndEvent, "active" | "over">) {
  const atual = ativo;
  const over = event.over === null ? null : String(event.over.id);
  const lado = ladoDe(event);
  definirDestino(
    atual === null || over === null || over === atual.chave || lado === null
      ? null
      : { chave: over, lado },
  );
}

/** The drop line's place while a chat drags, for the sidebar to draw. */
export function useJocaThreadDropTarget(): JocaDestinoDoArrasto | null {
  return useSyncExternalStore(
    (ouvinte) => {
      ouvintes.add(ouvinte);
      return () => {
        ouvintes.delete(ouvinte);
      };
    },
    () => destino,
    () => null,
  );
}

/** A one-pixel line between two rows; its negative margins keep the rows still. */
export const JOCA_CHAT_DROP_LINE_CLASS =
  "pointer-events-none mx-2 -my-px h-px shrink-0 list-none bg-primary/50";

/**
 * Called in the T3 drag end before its folder check: false when the drag is not a chat reorder
 * (`arrasto` null: not manual or no folders). Dropped on a normal chat of the same folder, plans
 * the move and hands the plan to `gravar`; null = refused (a machine that must write is off).
 */
export function dropJocaThread(
  event: Pick<DragEndEvent, "active" | "over">,
  arrasto: JocaArrastoDeChats | null,
  gravar: (plano: JocaPlanoDeOrdem | null) => void,
): boolean {
  finishJocaThreadDrag();
  if (arrasto === null) return false;
  const movido = String(event.active.id);
  const vizinhos = vizinhosDe(arrasto, movido);
  if (vizinhos === null) return false;
  const alvo = event.over === null ? null : String(event.over.id);
  const lado = ladoDe(event);
  if (alvo === null || alvo === movido || !vizinhos.has(alvo) || lado === null) return true;
  // The side comes from where the chat started, so a drop on another chat always moves it.
  const ordenados = arrasto.pastas.find((chats) =>
    chats.some((chat) => jocaChaveDoChat(chat) === movido),
  )!;
  gravar(
    jocaPlanoNaPasta({ ordenados, movido, destino: { alvo, lado }, gravaveis: arrasto.gravaveis }),
  );
  return true;
}

type JocaResultado = { readonly _tag: string };

/** Writes a plan one chat at a time on its own machine; a refusal or a failure says so. */
export async function jocaGravarOrdem(
  plano: JocaPlanoDeOrdem | null,
  reorder: (chave: string, orderKey: string) => Promise<JocaResultado> | null,
): Promise<boolean> {
  const m = await getMessages();
  const falhou = (description?: string) => {
    toastManager.add({
      type: "error",
      title: m(msg("Could not move the thread")),
      ...(description === undefined ? {} : { description }),
    });
    return false;
  };
  if (plano === null) return falhou();
  for (const { chave, orderKey } of plano) {
    const pedido = reorder(chave, orderKey);
    if (pedido === null) return falhou();
    const resultado = await pedido.catch((error: unknown) => {
      console.warn("[joca] could not reorder a thread", chave, error);
      return { _tag: "Failure" };
    });
    if (resultado._tag !== "Success") return falhou();
  }
  return true;
}
