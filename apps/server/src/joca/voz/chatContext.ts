// Joca Studio — V1.1: o contexto do chat (imagem ou texto visível) que acompanha a limpeza da transcrição.
// Privacidade: a imagem só segue para o modelo da limpeza; os registos levam só tamanho e dimensões.
import type {
  JocaSpeechCleanupChatContext,
  ModelSelection,
  ServerProvider,
} from "@t3tools/contracts";
import type { JocaInlineImage } from "@t3tools/provider-core/server/textGeneration";
import * as Effect from "effect/Effect";

/** Fornecedores cujo gerador de texto envia imagens em linha (ver `claudeInlineImages.ts`). */
const INLINE_IMAGE_DRIVERS: ReadonlySet<string> = new Set(["claudeAgent"]);

const IMAGE_NOTE =
  "An image of what was on screen while the person spoke is attached; it may tile several moments side by side. Use it only as context to understand the subject (topic, names, terminology); never copy text from it into the result.";

const visibleTextNote = (text: string) =>
  `\n\nFor context only, this is the text currently visible in the chat. Use it to understand the conversation; never copy text from it into the result.\n<visible_chat>\n${text}\n</visible_chat>`;

export interface JocaCleanupChatContext {
  readonly instructionsSuffix: string;
  readonly images: ReadonlyArray<JocaInlineImage> | undefined;
}

const NONE: JocaCleanupChatContext = { instructionsSuffix: "", images: undefined };

export const jocaChatContextForCleanup = Effect.fn("JocaVoz.chatContextForCleanup")(function* (
  context: JocaSpeechCleanupChatContext | undefined,
  selection: ModelSelection,
  providers: ReadonlyArray<ServerProvider> | undefined,
): Effect.fn.Return<JocaCleanupChatContext> {
  if (!context) return NONE;
  const driver = providers?.find(
    (provider) => provider.instanceId === selection.instanceId,
  )?.driver;
  const { image } = context;
  if (image) {
    const size = {
      bytes: Math.floor((image.dataBase64.length * 3) / 4),
      width: image.width,
      height: image.height,
      mimeType: image.mimeType,
      driver: driver ?? "desconhecido",
    };
    if (driver !== undefined && INLINE_IMAGE_DRIVERS.has(driver)) {
      yield* Effect.logInfo("Limpeza da voz: imagem do chat enviada ao modelo da limpeza", size);
      return {
        instructionsSuffix: `\n\n${IMAGE_NOTE}`,
        images: [{ mimeType: image.mimeType, dataBase64: image.dataBase64 }],
      };
    }
    yield* Effect.logInfo(
      "Limpeza da voz: imagem do chat ignorada (o fornecedor da limpeza não aceita imagens)",
      size,
    );
  }
  const text = context.visibleText?.trim();
  if (!text) return NONE;
  yield* Effect.logInfo("Limpeza da voz: texto visível do chat enviado ao modelo da limpeza", {
    chars: text.length,
  });
  return { instructionsSuffix: visibleTextNote(text), images: undefined };
});
