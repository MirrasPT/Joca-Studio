// Joca Studio — ATUALIZAR: que versão descarregada oferecer no aviso «Atualizar e reiniciar».
import type { DesktopUpdateState } from "@t3tools/contracts";

import { JOCA_ASSISTANT_ROUTE } from "../assistente/janela";

/** A versão pronta a instalar, se ainda não foi oferecida e esta não é a janela flutuante do JOCA. */
export function versaoProntaAMostrar(
  state: DesktopUpdateState | null,
  jaMostradas: ReadonlySet<string>,
  caminho: string,
): string | null {
  if (state === null || state.status !== "downloaded") return null;
  const versao = state.downloadedVersion;
  if (versao === null || jaMostradas.has(versao)) return null;
  return caminho.startsWith(JOCA_ASSISTANT_ROUTE) ? null : versao;
}
