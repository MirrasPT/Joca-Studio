import { useLocation } from "@tanstack/react-router";
import { useEffect } from "react";

import { escolherSeparador, guardarUltimoAssistente, type SeparadorDaBarra } from "./barStore";

// Outlives the sidebar: coming back from Settings to the same chat is not a new one.
// Without a tab it was only the start, which leaves the tab as the person left it.
let vista: { readonly rota: string; readonly separador: SeparadorDaBarra | null } | null = null;

/** Opening a chat from the search, the history or a link shows the tab its row is in. */
export function useSeparadorDaRota(rota: string | null, separador: SeparadorDaBarra | null) {
  const nasDefinicoes = useLocation({
    select: ({ pathname }) => pathname.startsWith("/settings"),
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the router is what changed: the tab follows it once, and after that it is the person's
  useEffect(() => {
    // Settings and the other pages with no chat are a start too: a chat opened from one is not it.
    const arranque = nasDefinicoes ? "settings" : rota?.startsWith("page:") ? rota : null;
    if (arranque !== null && vista === null) vista = { rota: arranque, separador: null };
    if (rota === null || separador === null) return;
    // A new assistant's chat can open before the list that says it is one: then it moves once.
    const afinalDeAssistente = separador === "assistentes" && vista?.separador === "chats";
    if (rota === vista?.rota && !afinalDeAssistente) return;
    const aArrancar = vista === null;
    vista = { rota, separador: aArrancar ? null : separador };
    if (separador === "assistentes") guardarUltimoAssistente(rota);
    if (!aArrancar) escolherSeparador(separador);
  }, [rota, separador, nasDefinicoes]);
}
