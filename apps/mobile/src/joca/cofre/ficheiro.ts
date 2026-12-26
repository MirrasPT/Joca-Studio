// Joca Studio — escolher o ficheiro de palavras-passe no telemóvel. A cópia que o seletor faz para a cache
// apaga-se logo depois de lida; o original é da pessoa, e o ecrã lembra-a de o apagar.
import { File, Paths } from "expo-file-system";

import { beginForegroundHandoff } from "../../lib/foreground-handoff";
import { isDocumentPickerCacheFile } from "../../lib/composerAttachmentFiles";

/** Same limit as the server's reader. */
const MAX_FICHEIRO = 4_000_000;

export interface FicheiroEscolhido {
  readonly nome: string;
  /** Base64 of the bytes. */
  readonly content: string;
}

export const escolherFicheiro = async (): Promise<FicheiroEscolhido | "grande" | null> => {
  const { getDocumentAsync } = await import("expo-document-picker");
  const endHandoff = beginForegroundHandoff();
  let resultado: Awaited<ReturnType<typeof getDocumentAsync>>;
  try {
    resultado = await getDocumentAsync({ copyToCacheDirectory: true });
  } finally {
    endHandoff();
  }
  const escolhido = resultado.canceled ? undefined : resultado.assets[0];
  if (escolhido === undefined) return null;
  const copia = new File(escolhido.uri);
  try {
    if ((escolhido.size ?? copia.size) > MAX_FICHEIRO) return "grande";
    return { nome: escolhido.name, content: await copia.base64() };
  } finally {
    if (isDocumentPickerCacheFile(escolhido.uri, Paths.cache.uri)) copia.delete();
  }
};
