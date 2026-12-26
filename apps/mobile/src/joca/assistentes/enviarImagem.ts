import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { type EnvironmentId, PROVIDER_SEND_TURN_MAX_ATTACHMENTS } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { getMessages, msg } from "gt-react-native";

import { uploadComposerAttachment } from "../../lib/attachmentUpload";
import { type DraftComposerImageAttachment, pickComposerImages } from "../../lib/composerImages";
import type { Resultado } from "../avisos/rpc";

/** What the server keeps in an assistant's folder. */
const MAXIMO_DE_BYTES = 8 * 1024 * 1024;

/** A photo or a GIF from the phone, through the composer's own picker; null when none was chosen. */
export async function escolherImagem(): Promise<Resultado<DraftComposerImageAttachment | null>> {
  const m = await getMessages();
  const { images, error } = await pickComposerImages({
    existingCount: PROVIDER_SEND_TURN_MAX_ATTACHMENTS - 1,
  });
  const [imagem] = images;
  if (imagem === undefined) {
    return error === null ? { _tag: "Success", value: null } : { _tag: "Failure", error };
  }
  return imagem.sizeBytes > MAXIMO_DE_BYTES
    ? { _tag: "Failure", error: m(msg("It has to be smaller than 8 MB.")) }
    : { _tag: "Success", value: imagem };
}

/** Sends the picture to the machine the assistant lives on; the value is what the server takes. */
export async function enviarImagem(
  environmentId: EnvironmentId,
  imagem: DraftComposerImageAttachment,
): Promise<Resultado<{ readonly attachmentId: string }>> {
  const m = await getMessages();
  return Effect.runPromise(
    uploadComposerAttachment(environmentId, imagem).pipe(
      Effect.match({
        onSuccess: (attachmentId) => ({ _tag: "Success" as const, value: { attachmentId } }),
        onFailure: (error) => ({
          _tag: "Failure" as const,
          error: errorDisplayMessage(error, m) ?? m(msg("Upload could not start")),
        }),
      }),
    ),
  );
}
