import {
  buildThumbnailCacheKey,
  ClientThumbnailCache,
  type JocaFiles,
  rootRefKey,
  type ThumbnailCacheEntry,
} from "@t3tools/client-runtime/state/joca-ficheiros";
import type { EnvironmentId, JocaFileEntry, JocaFileRootRef } from "@t3tools/contracts";

const cache = new ClientThumbnailCache({ maxEntries: 200, maxBytes: 32 * 1024 * 1024 });

const MAX_SOURCE_BYTES = 20 * 1024 * 1024;
const VIDEO_TIMEOUT_MS = 5_000;

// Two at a time: decoding a folder full of large files would stall the interface.
const lanes: [Promise<unknown>, Promise<unknown>] = [Promise.resolve(), Promise.resolve()];
let nextLane = 0;
function inLane<T>(signal: AbortSignal, task: () => Promise<T>): Promise<T> {
  const lane = nextLane;
  nextLane = 1 - nextLane;
  const run = lanes[lane === 0 ? 0 : 1].then(() => {
    signal.throwIfAborted();
    return task();
  });
  lanes[lane === 0 ? 0 : 1] = run.catch(() => undefined);
  return run;
}

async function drawThumbnail(
  width: number,
  height: number,
  maxSize: number,
  draw: (canvas: HTMLCanvasElement, context: CanvasRenderingContext2D) => unknown,
): Promise<ThumbnailCacheEntry | null> {
  if (width === 0 || height === 0) return null;
  const scale = Math.min(maxSize / Math.max(width, height), 1);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext("2d");
  if (context === null) return null;
  await draw(canvas, context);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/webp"));
  return blob === null
    ? null
    : { url: URL.createObjectURL(blob), byteLength: blob.size, revokeOnEvict: true };
}

async function fetchSource(url: string, signal: AbortSignal): Promise<Blob | null> {
  const response = await fetch(url, { signal });
  return response.ok ? response.blob() : null;
}

async function pdfThumbnail(url: string, maxSize: number, signal: AbortSignal) {
  const source = await fetchSource(url, signal);
  if (source === null) return null;
  const { openPdf } = await import("~/components/files/pdfDocument");
  const loading = openPdf(await source.arrayBuffer());
  try {
    const pdf = await loading.promise;
    const page = await pdf.getPage(1);
    const full = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: maxSize / Math.max(full.width, full.height, 1) });
    return await drawThumbnail(
      viewport.width,
      viewport.height,
      maxSize,
      (canvas, canvasContext) => page.render({ canvas, canvasContext, viewport }).promise,
    );
  } finally {
    await loading.destroy();
  }
}

async function imageThumbnail(url: string, maxSize: number, signal: AbortSignal) {
  const source = await fetchSource(url, signal);
  if (source === null) return null;
  const image = await createImageBitmap(source);
  try {
    return await drawThumbnail(image.width, image.height, maxSize, (canvas, context) =>
      context.drawImage(image, 0, 0, canvas.width, canvas.height),
    );
  } finally {
    image.close();
  }
}

async function videoThumbnail(url: string, maxSize: number, stopped: AbortSignal) {
  const video = document.createElement("video");
  const signal = AbortSignal.any([AbortSignal.timeout(VIDEO_TIMEOUT_MS), stopped]);
  const wait = (event: string) =>
    new Promise<void>((resolve, reject) => {
      video.addEventListener(event, () => resolve(), { once: true, signal });
      video.addEventListener("error", () => reject(new Error("The video cannot be read.")), {
        once: true,
        signal,
      });
      signal.addEventListener("abort", () => reject(new Error("The video took too long.")));
    });
  video.muted = true;
  video.preload = "metadata";
  video.crossOrigin = "anonymous";
  try {
    const loaded = wait("loadeddata");
    video.src = url;
    await loaded;
    const seeked = wait("seeked");
    video.currentTime = Math.min(1, (video.duration || 0) / 2);
    await seeked;
    return await drawThumbnail(video.videoWidth, video.videoHeight, maxSize, (canvas, context) =>
      context.drawImage(video, 0, 0, canvas.width, canvas.height),
    );
  } finally {
    video.removeAttribute("src");
    video.load();
  }
}

const RENDERERS = {
  "client-pdf": pdfThumbnail,
  "client-image": imageThumbnail,
  "client-video": videoThumbnail,
};

/** `null` when the file has no thumbnail; the caller keeps its icon. */
export function loadEntryThumbnail(input: {
  readonly environmentId: EnvironmentId;
  readonly rootRef: JocaFileRootRef;
  readonly entry: JocaFileEntry;
  readonly maxSize: number;
  readonly files: JocaFiles;
  readonly assetUrl: () => Promise<string | null>;
  /** Aborted when the file leaves the screen. */
  readonly signal: AbortSignal;
}): Promise<ThumbnailCacheEntry | null> {
  const { entry, files, maxSize, rootRef } = input;
  const key = buildThumbnailCacheKey({
    environmentId: input.environmentId,
    rootKey: rootRefKey(rootRef),
    path: entry.path,
    modifiedAtMs: entry.modifiedAtMs,
    sizeBytes: entry.sizeBytes,
    maxSize,
  });
  return cache
    .getOrLoad(
      key,
      async (signal) => {
        const found = await files.getThumbnail({ rootRef, path: entry.path, maxSize }, signal);
        if (found.kind === "unsupported") return null;
        if (found.kind === "data-url") {
          return found.dataUrl === undefined
            ? null
            : { url: found.dataUrl, byteLength: found.dataUrl.length };
        }
        // A video streams only the part it needs; the others are read whole.
        if (found.kind !== "client-video" && (found.sizeBytes ?? 0) > MAX_SOURCE_BYTES) return null;
        const render = RENDERERS[found.kind];
        const url = await input.assetUrl();
        return url === null ? null : inLane(signal, () => render(url, maxSize, signal));
      },
      input.signal,
    )
    .catch(() => null);
}
