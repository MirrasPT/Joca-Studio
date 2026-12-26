// Joca Studio T3 — A5: o site que o agente abre vai para o painel lateral, nunca para a janela flutuante.
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";

import { useRightPanelStore } from "../../rightPanelStore";
import { isAnnotationHeld } from "../preview/annotationHold";

/**
 * Adds the tab to the thread's panel and shows it. Both store calls are automatic updates,
 * so an agent reveal never moves keyboard focus away from the composer. While the user
 * annotates (U5), the tab only joins the tab bar.
 */
export function revealBrowserTabInPanel(threadRef: ScopedThreadRef, tabId: string): void {
  const store = useRightPanelStore.getState();
  const surfacesNow = () =>
    useRightPanelStore.getState().byThreadKey[scopedThreadKey(threadRef)]?.surfaces ?? [];
  const tabIds = surfacesNow().flatMap((surface) =>
    surface.kind === "preview" && surface.resourceId ? [surface.resourceId] : [],
  );
  if (!tabIds.includes(tabId)) store.reconcileBrowserSurfaces(threadRef, [...tabIds, tabId]);
  const surface = surfacesNow().find(
    (entry) => entry.kind === "preview" && entry.resourceId === tabId,
  );
  if (surface && !isAnnotationHeld(threadRef)) store.revealSurface(threadRef, surface.id);
}
