// Joca Studio — V1.1: imagens enviadas ao Claude Code em linha (base64 no stdin), nunca escritas em disco.
// Desde o T3 de 20 nov o `claude -p` da geração de texto já fala `stream-json` com imagens (anexos do
// chat lidos do disco, `readImageBlocks`); as nossas entram como blocos a mais na mesma mensagem.
import type { JocaInlineImage } from "@t3tools/provider-core/server/textGeneration";

/** Blocos `image` (base64) do Claude para as imagens em linha da limpeza da voz. */
export function jocaClaudeImageBlocks(images: ReadonlyArray<JocaInlineImage> | undefined) {
  return (images ?? []).map((image) => ({
    type: "image" as const,
    source: { type: "base64" as const, media_type: image.mimeType, data: image.dataBase64 },
  }));
}
