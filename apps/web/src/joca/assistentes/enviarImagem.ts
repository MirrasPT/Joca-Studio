import { resolveAssetUrl } from "@t3tools/client-runtime/state/assets";
import { errorDisplayMessage, translatableError } from "@t3tools/client-runtime/errors";
import { attachmentUploadError } from "@t3tools/client-runtime/state/attachment-uploads";
import { runAttachmentUploadCycle } from "@t3tools/client-runtime/state/attachments";
import {
  type EnvironmentId,
  PROVIDER_SEND_TURN_SUPPORTED_IMAGE_MIME_TYPES,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { getMessages, msg } from "gt-react";

import { appAtomRegistry } from "../../rpc/atomRegistry";
import { attachmentEnvironment } from "../../state/attachments";
import { readPreparedConnection } from "../../state/session";
import type { Resultado } from "../assistente/avisos/rpc";

/** What the server keeps in an assistant's folder. */
const TIPOS = PROVIDER_SEND_TURN_SUPPORTED_IMAGE_MIME_TYPES.filter((tipo) =>
  ["image/png", "image/jpeg", "image/webp", "image/gif"].includes(tipo),
);
export const TIPOS_DE_IMAGEM = TIPOS.join(",");
const MAXIMO_DE_BYTES = 8 * 1024 * 1024;

export type ProblemaDaImagem = "tipo" | "tamanho";

export function problemaDaImagem(ficheiro: Pick<File, "type" | "size">): ProblemaDaImagem | null {
  if (!TIPOS.some((tipo) => tipo === ficheiro.type.toLowerCase())) return "tipo";
  return ficheiro.size === 0 || ficheiro.size > MAXIMO_DE_BYTES ? "tamanho" : null;
}

async function enviarBytes(input: {
  readonly url: string;
  readonly ficheiro: File;
  readonly mimeType: string;
  readonly signal: AbortSignal;
}): Promise<void> {
  const resposta = await fetch(input.url, {
    method: "POST",
    headers: { "Content-Type": input.mimeType },
    body: input.ficheiro,
    signal: input.signal,
  });
  if (!resposta.ok) throw translatableError(msg`Upload rejected (${{ status: resposta.status }})`);
}

/** Sends the picture to the machine the assistant lives on; the value is what the server takes. */
export async function enviarImagem(
  environmentId: EnvironmentId,
  ficheiro: File,
): Promise<Resultado<{ readonly attachmentId: string }>> {
  const m = await getMessages();
  const mimeType = TIPOS.find((tipo) => tipo === ficheiro.type.toLowerCase());
  if (mimeType === undefined) return { _tag: "Failure", error: m(msg("Unsupported image type")) };
  const resultado = await Effect.runPromise(
    runAttachmentUploadCycle({
      registry: appAtomRegistry,
      createUploadUrl: attachmentEnvironment.createUploadUrl,
      remove: attachmentEnvironment.remove,
      environmentId,
      upload: {
        name: ficheiro.name.slice(0, 255) || "image",
        mimeType,
        sizeBytes: ficheiro.size,
      },
      resolveUploadUrl: (relativeUrl) => {
        const ligacao = readPreparedConnection(environmentId);
        return ligacao ? resolveAssetUrl(ligacao.httpBaseUrl, relativeUrl) : null;
      },
      transport: (url) =>
        Effect.tryPromise({
          try: (signal) => enviarBytes({ url, ficheiro, mimeType, signal }),
          catch: attachmentUploadError,
        }),
    }),
  );
  return resultado.status === "uploaded"
    ? { _tag: "Success", value: { attachmentId: resultado.attachmentId } }
    : {
        _tag: "Failure",
        error:
          (resultado.step === "transfer" ? errorDisplayMessage(resultado.error, m) : null) ??
          m(msg("Upload could not start")),
      };
}
