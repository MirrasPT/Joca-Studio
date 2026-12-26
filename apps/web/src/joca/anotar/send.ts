// Joca Studio T3 — C3: entrega das zonas ao compositor do chat pelo mesmo caminho da anotação do
// browser do T3 (`PreviewView.tsx`): uma anotação + uma imagem com o mesmo id, por zona.
// Nada se envia: fica tudo no rascunho do compositor para o dono rever.

import {
  PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
  type PreviewAnnotationPayload,
  type PreviewAnnotationPoint,
  type ScopedThreadRef,
} from "@t3tools/contracts";

import { readPreviewAnnotationTheme } from "~/browser/annotationTheme";

import {
  type ComposerImageAttachment,
  type DraftId,
  useComposerDraftStore,
} from "~/composerDraftStore";
import { dataUrlToFile } from "~/lib/imageCompression";

import type { ZoneCapture, ZoneRect } from "./capture";

export interface AnnotatedZone {
  readonly id: string;
  /** Em coordenadas do conteúdo do visualizador (o scroll já lá está dentro). */
  readonly rect: ZoneRect;
  readonly comment: string;
  readonly capture: ZoneCapture | null;
  readonly text: string;
  readonly pending: boolean;
  /** JOCA: anotar-ferramentas — zona desenhada à mão: o traço, cujo retângulo é `rect`. */
  readonly stroke?: AnnotatedStroke | undefined;
}

export interface AnnotatedStroke {
  /** O `d` de cada troço do traço, em coordenadas do conteúdo (`annotationStroke`). */
  readonly paths: ReadonlyArray<string>;
  readonly points: ReadonlyArray<PreviewAnnotationPoint>;
  readonly width: number;
}

/** Junta as zonas ao rascunho e devolve quantos recortes ficaram de fora. */
export function addZonesToComposer(
  target: ScopedThreadRef | DraftId,
  source: string,
  zones: ReadonlyArray<AnnotatedZone>,
): number {
  const store = useComposerDraftStore.getState();
  const fileName = source.split(/[\\/]/).pop() || source;
  const createdAt = new Date().toISOString();
  let dropped = 0;
  const strokeColor = readPreviewAnnotationTheme().primary;
  zones.forEach((zone, index) => {
    const file = zone.capture
      ? dataUrlToFile(zone.capture.dataUrl, `annotation-${zone.id}.png`, "image/png")
      : null;
    const fits = file !== null && file.size > 0 && file.size <= PROVIDER_SEND_TURN_MAX_IMAGE_BYTES;
    if (file && !fits) dropped += 1;
    const comment = [
      zone.comment.trim(),
      zone.text ? `Text in the zone:\n${zone.text}` : "",
    ].filter(Boolean);
    const annotation: PreviewAnnotationPayload = {
      id: zone.id,
      pageUrl: source,
      // oxlint-disable-next-line t3code/no-untranslated-copy -- page title the agent reads with the annotation, like the browser's page titles
      pageTitle: `${fileName} · zone ${index + 1}`,
      comment: comment.join("\n\n"),
      elements: [],
      regions: zone.stroke ? [] : [{ id: `${zone.id}-region`, rect: zone.rect }],
      strokes: zone.stroke
        ? [
            {
              id: `${zone.id}-stroke`,
              color: strokeColor,
              width: zone.stroke.width,
              points: zone.stroke.points,
              bounds: zone.rect,
            },
          ]
        : [],
      styleChanges: [],
      screenshot:
        fits && zone.capture
          ? {
              dataUrl: zone.capture.dataUrl,
              width: zone.capture.width,
              height: zone.capture.height,
              cropRect: zone.rect,
            }
          : null,
      createdAt,
    };
    store.addPreviewAnnotation(target, annotation);
    if (!fits || !zone.capture) return;
    const image: ComposerImageAttachment = {
      type: "image",
      id: zone.id,
      name: file.name,
      mimeType: file.type,
      sizeBytes: file.size,
      previewUrl: zone.capture.dataUrl,
      file,
    };
    if (!store.addImage(target, image)) dropped += 1;
  });
  return dropped;
}
