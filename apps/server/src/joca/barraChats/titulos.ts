// JOCA: BARRA-CHATS — que títulos se podem encurtar: só os gerados pelo T3 e com mais de 3 palavras.
// O T3 não separa um nome dado pelo dono de um dado por um agente (`titleRenamed`); na dúvida, fica.
import { MAX_THREAD_TITLE_WORDS } from "@t3tools/provider-core/server/textGenerationUtils";

/** O sufixo do comando que grava um título gerado (`ThreadTitleRegenerationService.ts:100`). */
const SUFIXO_GERADO = ":title-complete";

export const contarPalavras = (titulo: string): number =>
  titulo.split(/\s+/).filter((palavra) => palavra.length > 0).length;

/**
 * Quem pôs o título atual, pelos eventos `thread.metadata-updated` do fio, do mais antigo ao mais
 * recente: o primeiro da última sequência com esse título. Sem eventos (semente da 1.ª mensagem ou
 * criação) ou com outro comando → «outro».
 */
export const origemDoTitulo = (
  eventos: ReadonlyArray<{ readonly commandId: string | null; readonly title: string }>,
  tituloAtual: string,
): "gerado" | "outro" => {
  let inicio = eventos.length - 1;
  if (inicio < 0 || eventos[inicio]?.title !== tituloAtual) return "outro";
  while (inicio > 0 && eventos[inicio - 1]?.title === tituloAtual) inicio -= 1;
  return eventos[inicio]?.commandId?.endsWith(SUFIXO_GERADO) === true ? "gerado" : "outro";
};

/** `origem` só conta quando o fio não diz `titleRenamed` (fios anteriores a 2026-11-19). */
export const podeEncurtar = (
  fio: {
    readonly title: string;
    readonly archivedAt: unknown;
    readonly titleRenamed?: boolean | undefined;
    readonly titleRegeneration?: unknown;
  },
  origem: "gerado" | "outro" | null,
): boolean => {
  if (fio.archivedAt != null || fio.titleRegeneration != null) return false;
  if (contarPalavras(fio.title) <= MAX_THREAD_TITLE_WORDS) return false;
  if (fio.titleRenamed !== undefined) return !fio.titleRenamed;
  return origem === "gerado";
};
