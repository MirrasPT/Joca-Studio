// JOCA: VOZ-LIVE — a chat not yet started takes its first message through the composer: the shared
// screen's pictures go in with what the composer already has.
import type { ComposerImageAttachment } from "../../composerDraftStore";
import { randomUUID } from "~/lib/utils";

export function withSharedScreen<Context extends { readonly images: ComposerImageAttachment[] }>(
  context: Context,
  pictures: ReadonlyArray<File> | undefined,
): Context {
  if (!pictures || pictures.length === 0) return context;
  return {
    ...context,
    images: [
      ...context.images,
      ...pictures.map((file): ComposerImageAttachment => ({
        type: "image",
        id: randomUUID(),
        name: file.name,
        mimeType: file.type,
        sizeBytes: file.size,
        previewUrl: URL.createObjectURL(file),
        file,
      })),
    ],
  };
}
