/**
 * Unified output builder shared by local, Gemini and Antigravity paths.
 * Always extracts full-resolution frames and closeup crops from the original video locally.
 */
// oxlint-disable effecttsgo/node-builtin-import -- reads stat size and creates frame output directories
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import type {
  JocaScreenChatBlock,
  JocaScreenMoment,
  JocaScreenRecordingMessage,
  JocaScreenTimeline,
  JocaScreenTranscriptSegment,
  JocaScreenTranscriptWord,
  JocaScreenVia,
} from "@t3tools/contracts";
import { formatScreenTimestamp, splitWordsIntoSentences } from "@t3tools/shared/jocaEcraClock";
import {
  afterDrag,
  lookupCursorAndElement,
  sharpFrameMs,
  snapTimestampToMouse,
  type ScreenVisualChange,
  type SelectedScreenMoment,
} from "./sinais.ts";
import type { ScreenTexts } from "./textos.ts";
import { extractAndAnnotateMomentImages } from "./video.ts";

export interface BuildUnifiedScreenMessageInput {
  readonly via: JocaScreenVia;
  readonly modelo: string;
  readonly videoPath: string;
  /** Where pictures are cut from: the video before it was compressed to fit in the chat. */
  readonly picturesFrom: string;
  readonly videoMimeType: string;
  readonly videoAttachmentId?: string | undefined;
  readonly width: number;
  readonly height: number;
  readonly durationMs: number;
  readonly timeline: JocaScreenTimeline;
  readonly language: string;
  readonly transcriptText: string;
  /** What was heard, when a video model corrected it. */
  readonly originalText?: string | undefined;
  readonly texts: ScreenTexts;
  /** Sentences for the person and the agent about what is missing. */
  readonly notes: ReadonlyArray<string>;
  readonly signal?: AbortSignal | undefined;
  readonly words: ReadonlyArray<JocaScreenTranscriptWord>;
  readonly selectedMoments: ReadonlyArray<SelectedScreenMoment>;
  readonly screenChanges: ReadonlyArray<ScreenVisualChange>;
  readonly framesDir: string;
  readonly onFrameSaved?: (
    momentId: string,
    variant: "inteira" | "perto",
    filePath: string,
  ) => string | undefined;
}

export async function buildUnifiedScreenMessage(
  input: BuildUnifiedScreenMessageInput,
): Promise<JocaScreenRecordingMessage> {
  NodeFS.mkdirSync(input.framesDir, { recursive: true });
  const videoBytes = NodeFS.statSync(input.videoPath).size;

  const segmentos: Array<{
    id: string;
    t0Ms: number;
    t1Ms: number;
    texto: string;
    momentosIds: Array<string>;
  }> =
    input.words.length > 0
      ? splitWordsIntoSentences(input.words).map((s) => ({
          ...s,
          momentosIds: [...s.momentosIds],
        }))
      : input.transcriptText.trim().length > 0
        ? [
            {
              id: "seg_01",
              t0Ms: 0,
              t1Ms: input.durationMs,
              texto: input.transcriptText.trim(),
              momentosIds: [],
            },
          ]
        : [];

  const inVideo = (ms: number) => Math.max(0, Math.min(input.durationMs || ms, Math.round(ms)));
  const timed = input.selectedMoments
    .map((item) => {
      let tsMs = inVideo(item.timestampMs);
      if (input.via === "gemini" || input.via === "antigravity") {
        tsMs = snapTimestampToMouse(input.timeline, tsMs);
      }
      // What the person marked stays at the instant they chose.
      if (!item.motivos.includes("marca")) tsMs = inVideo(afterDrag(input.timeline, tsMs));
      return { item, tsMs };
    })
    .sort((a, b) => a.tsMs - b.tsMs);
  // Moments of one selection end up at the same instant: one picture says them all.
  const moments: typeof timed = [];
  for (const next of timed) {
    const previous = moments.at(-1);
    if (previous?.tsMs !== next.tsMs) {
      moments.push(next);
      continue;
    }
    const said = [...new Set([previous.item.descricao, next.item.descricao])];
    previous.item = {
      ...previous.item,
      motivos: [...new Set([...previous.item.motivos, ...next.item.motivos])],
      descricao: said.join(" "),
    };
  }
  const momentosOut: Array<JocaScreenMoment> = [];

  for (let idx = 0; idx < moments.length; idx += 1) {
    const { item, tsMs } = moments[idx]!;
    const num = String(momentosOut.length + 1).padStart(2, "0");
    const momId = `mom_${num}`;
    const tsLabel = formatScreenTimestamp(tsMs);

    const looked = lookupCursorAndElement(input.timeline, tsMs);
    const cursor = item.cursor ?? looked.cursor;
    const bounds = looked.element?.bounds ?? null;

    const fullPath = NodePath.join(input.framesDir, `full_${num}.jpg`);
    const cropPath = NodePath.join(input.framesDir, `crop_${num}.jpg`);
    const images = await extractAndAnnotateMomentImages({
      videoPath: input.picturesFrom,
      width: input.width,
      height: input.height,
      // The picture may come a little later, sharper. The moment keeps its own time.
      timestampMs: sharpFrameMs(
        tsMs,
        input.screenChanges,
        input.timeline,
        Math.min(
          (moments[idx + 1]?.tsMs ?? Number.POSITIVE_INFINITY) - 100,
          (input.durationMs || Number.POSITIVE_INFINITY) - 100,
        ),
      ),
      cursor,
      bounds,
      fullOutPath: fullPath,
      cropOutPath: cropPath,
      signal: input.signal,
    }).catch(() => null);
    input.signal?.throwIfAborted();
    // One picture that cannot be cut must not lose the recording: the video has that moment.
    if (images === null) continue;

    const fullAttachmentId = input.onFrameSaved?.(momId, "inteira", fullPath);
    const cropAttachmentId = images.perto && input.onFrameSaved?.(momId, "perto", cropPath);

    let frase = item.frase;
    if (segmentos.length > 0) {
      let bestSeg = segmentos[0]!;
      let bestDist =
        tsMs >= bestSeg.t0Ms && tsMs <= bestSeg.t1Ms
          ? 0
          : Math.min(Math.abs(tsMs - bestSeg.t0Ms), Math.abs(tsMs - bestSeg.t1Ms));
      for (let i = 1; i < segmentos.length; i += 1) {
        const seg = segmentos[i]!;
        const dist =
          tsMs >= seg.t0Ms && tsMs <= seg.t1Ms
            ? 0
            : Math.min(Math.abs(tsMs - seg.t0Ms), Math.abs(tsMs - seg.t1Ms));
        if (dist < bestDist) {
          bestSeg = seg;
          bestDist = dist;
        }
      }
      bestSeg.momentosIds.push(momId);
      if (!frase) frase = bestSeg.texto;
    }

    const elemOut = looked.element
      ? {
          app: looked.element.app ?? input.timeline.appName ?? "",
          janela: looked.element.windowTitle ?? input.timeline.windowTitle ?? "",
          seletor: looked.element.selector ?? null,
          papel: looked.element.role ?? null,
          texto: looked.element.text ?? null,
          bounds: looked.element.bounds ?? null,
        }
      : null;

    momentosOut.push({
      id: momId,
      timestampMs: tsMs,
      timestampLabel: tsLabel,
      motivos: [...item.motivos],
      palavraDeitica: item.palavraDeitica,
      frase,
      descricao: item.descricao,
      cursor,
      elemento: elemOut,
      imagens: {
        inteira: {
          ...images.inteira,
          ...(fullAttachmentId ? { attachmentId: fullAttachmentId } : {}),
        },
        ...(images.perto
          ? {
              perto: {
                ...images.perto,
                ...(cropAttachmentId ? { attachmentId: cropAttachmentId } : {}),
              },
            }
          : {}),
      },
    });
  }

  const { texts } = input;
  const momById = new Map(momentosOut.map((m) => [m.id, m]));
  const attachedMomentIds = new Set<string>();
  const blocos: Array<JocaScreenChatBlock> = [];
  const mdLines: Array<string> = [
    `### ${texts.title} (${formatScreenTimestamp(input.durationMs)})${input.timeline.windowTitle ? `: ${input.timeline.windowTitle}` : ""}`,
    `*${texts.prepared[input.via]}. ${texts.videoKept}*`,
    ...input.notes.map((note) => `*${note}*`),
    "",
  ];

  const appendMoment = (m: JocaScreenMoment) => {
    attachedMomentIds.add(m.id);
    const elInfo = m.elemento?.seletor
      ? ` | \`${m.elemento.seletor}\` («${m.elemento.texto ?? ""}»)`
      : m.elemento?.texto
        ? ` | «${m.elemento.texto}»`
        : "";
    const nota =
      `> ${texts.moment} \`${m.id}\` ${texts.at} **[${m.timestampLabel}]** ` +
      `(${texts.signals}: ${m.motivos.map((reason) => texts.reasons[reason]).join(", ")}` +
      (m.cursor
        ? `; ${texts.cursor}: ${m.cursor.x},${m.cursor.y}${m.cursor.clique ? `, ${texts.click}` : ""}`
        : "") +
      `${elInfo}): ${m.descricao}`;
    blocos.push({ tipo: "texto", texto: nota });
    blocos.push({
      tipo: "imagem",
      momentoId: m.id,
      variante: "inteira",
      path: m.imagens.inteira.path,
      ...(m.imagens.inteira.attachmentId ? { attachmentId: m.imagens.inteira.attachmentId } : {}),
      legenda: `[${m.timestampLabel}] ${texts.fullPicture}: ${m.descricao}`,
    });
    const { perto } = m.imagens;
    if (perto) {
      blocos.push({
        tipo: "imagem",
        momentoId: m.id,
        variante: "perto",
        path: perto.path,
        ...(perto.attachmentId ? { attachmentId: perto.attachmentId } : {}),
        legenda: `[${m.timestampLabel}] ${texts.closePicture}: ${m.descricao}`,
      });
    }
    mdLines.push(nota);
  };

  for (const seg of segmentos) {
    const line = `**[${formatScreenTimestamp(seg.t0Ms)}]** ${seg.texto}`;
    blocos.push({ tipo: "texto", texto: line });
    mdLines.push(line);
    for (const mid of seg.momentosIds) {
      const m = momById.get(mid);
      if (m) appendMoment(m);
    }
    mdLines.push("");
  }

  for (const m of momentosOut) {
    if (!attachedMomentIds.has(m.id)) {
      appendMoment(m);
      mdLines.push("");
    }
  }

  const normalizedVideoPath = input.videoPath.replaceAll("\\", "/");
  const finalSegments: ReadonlyArray<JocaScreenTranscriptSegment> = segmentos;

  return {
    versao: 1,
    via: input.via,
    modelo: input.modelo,
    gravacao: {
      videoPath: normalizedVideoPath,
      ...(input.videoAttachmentId ? { videoAttachmentId: input.videoAttachmentId } : {}),
      duracaoMs: input.durationMs,
      largura: input.width,
      altura: input.height,
      tamanhoBytes: videoBytes,
      ...(input.timeline.appName ? { appOrigem: input.timeline.appName } : {}),
      ...(input.timeline.windowTitle ? { tituloJanela: input.timeline.windowTitle } : {}),
      ...(input.timeline.pageUrl ? { pageUrl: input.timeline.pageUrl } : {}),
    },
    transcricao: {
      lingua: input.language,
      texto: input.transcriptText.trim(),
      ...(input.originalText ? { textoOriginal: input.originalText.trim() } : {}),
      segmentos: finalSegments,
      palavras: input.words.map((w) => ({
        palavra: w.palavra,
        t0Ms: Math.round(w.t0Ms),
        t1Ms: Math.round(w.t1Ms),
      })),
    },
    momentos: momentosOut,
    mensagemChat: {
      textoComMarcas: mdLines.join("\n").trim(),
      blocos,
      videoAnexo: {
        path: normalizedVideoPath,
        ...(input.videoAttachmentId ? { attachmentId: input.videoAttachmentId } : {}),
        mimeType: input.videoMimeType,
        bytes: videoBytes,
      },
    },
  };
}
