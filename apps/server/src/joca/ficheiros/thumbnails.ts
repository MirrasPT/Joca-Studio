// oxlint-disable effecttsgo/node-builtin-import -- bounded reads of files already checked by the path guard
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Semaphore from "effect/Semaphore";

import { JocaFilesError, type JocaFilesThumbnailResult } from "@t3tools/contracts";
import type * as ProcessRunner from "../../processRunner.ts";
import { ffmpegCommand } from "../ecra/ffmpeg.ts";
import { classifyThumbnailKind } from "./pathGuard.ts";

const MAX_CACHE_ENTRIES = 160;
const MAX_CACHE_BYTES = 24 * 1024 * 1024;
// Larger images go through ffmpeg, or the client scales them.
const MAX_IMAGE_INLINE_BYTES = 128 * 1024;
const MAX_SVG_INLINE_BYTES = 256 * 1024;
const MAX_FRAME_BYTES = 256 * 1024;
const THUMB_IO_TIMEOUT = Duration.seconds(5);
const FRAME_TIMEOUT = Duration.millis(3_500);

const SIGNATURE_BYTES = 12;
/**
 * The only formats ffmpeg may open, by their first bytes. Left to choose, it recognizes playlists
 * under any name, and those make it read other files.
 */
const FORMATS: ReadonlyArray<{
  readonly at: number;
  readonly bytes: string;
  readonly format: string;
}> = [
  { at: 0, bytes: "\x89PNG\r\n\x1a\n", format: "png_pipe" },
  { at: 0, bytes: "\xff\xd8\xff", format: "jpeg_pipe" },
  { at: 0, bytes: "GIF8", format: "gif" },
  { at: 0, bytes: "BM", format: "bmp_pipe" },
  { at: 0, bytes: "\0\0\x01\0", format: "ico" },
  { at: 8, bytes: "WEBP", format: "webp_pipe" },
  { at: 8, bytes: "AVI ", format: "avi" },
  { at: 0, bytes: "\x1aE\xdf\xa3", format: "matroska" },
  { at: 0, bytes: "OggS", format: "ogg" },
  // AVIF, MP4 and MOV. Older MOV files start with one of the other boxes.
  ...["ftyp", "moov", "mdat", "wide", "free", "skip"].map((bytes) => ({
    at: 4,
    bytes,
    format: "mov",
  })),
];

async function readFormat(filePath: string): Promise<string | null> {
  const file = await NodeFSP.open(filePath, "r");
  try {
    const { buffer, bytesRead } = await file.read(Buffer.alloc(SIGNATURE_BYTES), 0);
    const head = buffer.toString("latin1", 0, bytesRead);
    return FORMATS.find(({ at, bytes }) => head.startsWith(bytes, at))?.format ?? null;
  } finally {
    await file.close();
  }
}

const IMAGE_MIME_BY_EXT: Readonly<Record<string, string>> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".bmp": "image/bmp",
  ".avif": "image/avif",
  ".ico": "image/x-icon",
  ".svg": "image/svg+xml",
};

interface CachedThumb {
  readonly dataUrl: string;
  readonly mimeType: string;
  readonly byteLength: number;
  readonly modifiedAtMs: number | null;
  readonly sizeBytes: number | null;
}

class BoundedThumbnailCache {
  private readonly entries = new Map<string, CachedThumb>();
  private totalBytes = 0;
  private readonly maxEntries: number;
  private readonly maxBytes: number;

  constructor(maxEntries: number = MAX_CACHE_ENTRIES, maxBytes: number = MAX_CACHE_BYTES) {
    this.maxEntries = maxEntries;
    this.maxBytes = maxBytes;
  }

  get size(): number {
    return this.entries.size;
  }

  get bytes(): number {
    return this.totalBytes;
  }

  get(key: string): CachedThumb | undefined {
    const found = this.entries.get(key);
    if (!found) return undefined;
    // Refresh recency for LRU ordering.
    this.entries.delete(key);
    this.entries.set(key, found);
    return found;
  }

  set(key: string, value: CachedThumb): void {
    if (value.byteLength > this.maxBytes) return;
    const existing = this.entries.get(key);
    if (existing) {
      this.totalBytes -= existing.byteLength;
      this.entries.delete(key);
    }
    this.entries.set(key, value);
    this.totalBytes += value.byteLength;
    while (this.entries.size > this.maxEntries || this.totalBytes > this.maxBytes) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) break;
      const oldest = this.entries.get(oldestKey);
      this.entries.delete(oldestKey);
      if (oldest) this.totalBytes -= oldest.byteLength;
    }
  }
}

/** One scaled JPEG frame, or `null` without ffmpeg or when it cannot read the file. */
const makeExtractFrame = (processRunner: ProcessRunner.ProcessRunner["Service"]) =>
  Effect.fn("JocaFicheiros.extractFrame")(function* (
    filePath: string,
    format: string,
    maxSize: number,
    seekSeconds: number,
  ) {
    const chunks: Array<Uint8Array> = [];
    const result = yield* processRunner
      .run({
        command: ffmpegCommand(),
        args: [
          "-hide_banner",
          "-loglevel",
          "error",
          "-protocol_whitelist",
          "file",
          "-f",
          format,
          // A .mov can keep its frames in another file.
          ...(format === "mov" ? ["-enable_drefs", "0"] : []),
          "-ss",
          String(seekSeconds),
          "-i",
          filePath,
          "-frames:v",
          "1",
          "-vf",
          `scale=${maxSize}:${maxSize}:force_original_aspect_ratio=decrease`,
          "-f",
          "image2pipe",
          "-c:v",
          "mjpeg",
          "pipe:1",
        ],
        timeout: FRAME_TIMEOUT,
        maxOutputBytes: MAX_FRAME_BYTES,
        onStdoutChunk: (chunk) => chunks.push(chunk),
      })
      .pipe(Effect.orElseSucceed(() => null));
    return result?.code === 0 && chunks.length > 0 ? Buffer.concat(chunks) : null;
  });

export function makeThumbnailGenerator(processRunner: ProcessRunner.ProcessRunner["Service"]) {
  const extractFrame = makeExtractFrame(processRunner);
  const cache = new BoundedThumbnailCache();
  const lanes = Semaphore.makeUnsafe(2);

  const generate = Effect.fn("JocaFicheiros.generateThumbnail")(function* (input: {
    readonly canonicalPath: string;
    readonly relativePath: string;
    readonly maxSize: number;
  }): Effect.fn.Return<JocaFilesThumbnailResult, JocaFilesError> {
    const stat = yield* Effect.tryPromise({
      try: () => NodeFSP.stat(input.canonicalPath),
      catch: (cause) =>
        new JocaFilesError({
          cause,
          reason: "not-found",
          operation: "thumbnail",
          path: input.relativePath,
          detail: `Could not stat '${input.relativePath}'.`,
        }),
    });

    if (!stat.isFile()) {
      return {
        kind: "unsupported",
        modifiedAtMs: null,
        sizeBytes: null,
        cacheHit: false,
      };
    }

    const modifiedAtMs = Number.isFinite(stat.mtimeMs) ? Math.trunc(stat.mtimeMs) : null;
    const sizeBytes = Number.isFinite(stat.size) ? Math.max(0, Math.trunc(stat.size)) : null;
    const kind = classifyThumbnailKind(input.canonicalPath);

    if (kind === "none") {
      return { kind: "unsupported", modifiedAtMs, sizeBytes, cacheHit: false };
    }
    if (kind === "pdf") {
      return { kind: "client-pdf", modifiedAtMs, sizeBytes, cacheHit: false };
    }

    const cacheKey = `${input.canonicalPath}:${modifiedAtMs ?? "u"}:${sizeBytes ?? "u"}:${input.maxSize}`;
    const cached = cache.get(cacheKey);
    if (cached !== undefined) {
      return {
        kind: "data-url",
        dataUrl: cached.dataUrl,
        mimeType: cached.mimeType,
        modifiedAtMs: cached.modifiedAtMs,
        sizeBytes: cached.sizeBytes,
        cacheHit: true,
      };
    }

    const ext = NodePath.extname(input.canonicalPath).toLowerCase();
    const maxInlineBytes = ext === ".svg" ? MAX_SVG_INLINE_BYTES : MAX_IMAGE_INLINE_BYTES;
    if (ext === ".svg" && stat.size > maxInlineBytes) {
      return { kind: "unsupported", modifiedAtMs, sizeBytes, cacheHit: false };
    }

    const format =
      ext === ".svg"
        ? null
        : yield* Effect.tryPromise({
            try: () => readFormat(input.canonicalPath),
            catch: (cause) =>
              new JocaFilesError({
                cause,
                reason: "io",
                operation: "thumbnail",
                path: input.relativePath,
                detail: `Failed to read thumbnail for '${input.relativePath}'.`,
              }),
          });
    if (ext !== ".svg" && format === null) {
      return { kind: "unsupported", modifiedAtMs, sizeBytes, cacheHit: false };
    }

    if (format !== null && (kind === "video" || stat.size > maxInlineBytes)) {
      const frame = yield* lanes.withPermits(1)(
        extractFrame(input.canonicalPath, format, input.maxSize, kind === "video" ? 1 : 0).pipe(
          // A clip shorter than a second has no frame there.
          Effect.filterOrElse(
            (found) => found !== null || kind !== "video",
            () => extractFrame(input.canonicalPath, format, input.maxSize, 0),
          ),
        ),
      );
      if (frame === null) {
        return {
          kind: kind === "video" ? "client-video" : "client-image",
          modifiedAtMs,
          sizeBytes,
          cacheHit: false,
        };
      }
      const dataUrl = `data:image/jpeg;base64,${frame.toString("base64")}`;
      const mimeType = "image/jpeg";
      cache.set(cacheKey, {
        dataUrl,
        mimeType,
        byteLength: dataUrl.length,
        modifiedAtMs,
        sizeBytes,
      });
      return { kind: "data-url", dataUrl, mimeType, modifiedAtMs, sizeBytes, cacheHit: false };
    }

    const mimeType = IMAGE_MIME_BY_EXT[ext] ?? "application/octet-stream";
    const bytesOpt = yield* lanes.withPermits(1)(
      Effect.tryPromise({
        try: () => NodeFSP.readFile(input.canonicalPath),
        catch: (cause) =>
          new JocaFilesError({
            cause,
            reason: "io",
            operation: "thumbnail",
            path: input.relativePath,
            detail: `Failed to read thumbnail for '${input.relativePath}'.`,
          }),
      }).pipe(Effect.timeoutOption(THUMB_IO_TIMEOUT)),
    );
    if (Option.isNone(bytesOpt)) {
      return yield* new JocaFilesError({
        reason: "timeout",
        operation: "thumbnail",
        path: input.relativePath,
        detail: `Reading thumbnail for '${input.relativePath}' timed out.`,
      });
    }
    const bytes = bytesOpt.value;
    if (bytes.byteLength > maxInlineBytes) {
      return { kind: "unsupported", modifiedAtMs, sizeBytes, cacheHit: false };
    }
    const dataUrl = `data:${mimeType};base64,${bytes.toString("base64")}`;
    cache.set(cacheKey, {
      dataUrl,
      mimeType,
      byteLength: dataUrl.length,
      modifiedAtMs,
      sizeBytes,
    });
    return {
      kind: "data-url",
      dataUrl,
      mimeType,
      modifiedAtMs,
      sizeBytes,
      cacheHit: false,
    };
  });

  return { generate };
}
