/**
 * CPU-only FFmpeg streaming + pure-TypeScript RGBA annotation for screen recordings.
 * Never buffers full video frames in memory (O(1) RAM even on 10-minute recordings).
 */
// oxlint-disable effecttsgo/node-builtin-import -- spawns ffmpeg directly with streaming pipes for bounded-memory video processing
// oxlint-disable effecttsgo/global-timers -- child process timeouts run at the native spawn boundary outside Effect fibers
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import type { JocaScreenElementBounds, JocaScreenImageFile } from "@t3tools/contracts";
import { ffmpegCommand, findFfmpeg } from "./ffmpeg.ts";
import type { ScreenVisualChange } from "./sinais.ts";

const DIFF_W = 320;
const DIFF_H = 180;
const DIFF_FRAME_BYTES = DIFF_W * DIFF_H;
const DIFF_PIXEL_THRESHOLD = 22;
const DIFF_MIN_RATIO = 0.015;

const BRAND_ORANGE: readonly [number, number, number] = [249, 115, 22];
const WHITE: readonly [number, number, number] = [255, 255, 255];

export interface VideoProbeInfo {
  readonly width: number;
  readonly height: number;
  readonly durationMs: number;
  readonly fps: number;
  readonly hasAudio: boolean;
}

function runFfmpeg(
  args: ReadonlyArray<string>,
  timeoutMs: number,
  signal?: AbortSignal,
  stdin?: Uint8Array,
): Promise<{ readonly stdout: Buffer; readonly stderr: string; readonly code: number }> {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const child = NodeChildProcess.spawn(ffmpegCommand(), ["-nostdin", ...args], {
      ...(signal ? { signal, killSignal: "SIGKILL" } : {}),
      stdio: [stdin ? "pipe" : "ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    const outChunks: Array<Buffer> = [];
    const errChunks: Array<Buffer> = [];
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill("SIGKILL");
      reject(new Error(`ffmpeg timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    child.stdout?.on("data", (chunk: Buffer) => outChunks.push(chunk));
    child.stderr?.on("data", (chunk: Buffer) => errChunks.push(chunk));
    child.on("error", (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });
    child.on("close", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        stdout: Buffer.concat(outChunks),
        stderr: Buffer.concat(errChunks).toString("utf8"),
        code: code ?? 1,
      });
    });

    if (stdin && child.stdin) {
      child.stdin.on("error", () => undefined);
      child.stdin.end(stdin);
    }
  });
}

export const isFfmpegAvailable = async (): Promise<boolean> => (await findFfmpeg()) !== null;

/** One picture size for the whole file: a resized window changes it halfway, and H.264 needs even numbers. */
const fixedSize = (width: number, height: number, maxWidth = width): string => {
  const scale = Math.min(1, maxWidth / width);
  const w = Math.max(2, Math.floor((width * scale) / 2) * 2);
  const h = Math.max(2, Math.floor((height * scale) / 2) * 2);
  return `scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:-1:-1,setsar=1`;
};

/** Reads what `ffmpeg -i` prints, because the downloaded build comes without ffprobe. */
export async function probeVideo(videoPath: string, signal?: AbortSignal): Promise<VideoProbeInfo> {
  const { stderr } = await runFfmpeg(["-hide_banner", "-i", videoPath], 15_000, signal);
  const video = /Stream #.*: Video: .*/.exec(stderr)?.[0];
  const size = video && /, (\d+)x(\d+)/.exec(video);
  if (!size) throw new Error(`Could not read the video: ${stderr.trim()}`);
  const clock = /Duration: (\d+):(\d+):([\d.]+)/.exec(stderr);
  return {
    width: Number(size[1]),
    height: Number(size[2]),
    // A browser recording does not say how long it is.
    durationMs: clock
      ? Math.round((Number(clock[1]) * 3600 + Number(clock[2]) * 60 + Number(clock[3])) * 1000)
      : 0,
    fps: Number(/([\d.]+) fps/.exec(video)?.[1] ?? 15),
    hasAudio: /Stream #.*: Audio: /.test(stderr),
  };
}

/**
 * Streams grayscale 320x180 frames at `sampleFps` (default 2 FPS) from FFmpeg and compares consecutive
 * frames in constant O(1) memory (~115 KB regardless of video duration).
 */
export function detectVisualChanges(
  videoPath: string,
  sourceWidth: number,
  sourceHeight: number,
  sampleFps = 2.0,
  timeoutMs = 120_000,
  signal?: AbortSignal,
): Promise<ReadonlyArray<ScreenVisualChange>> {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const child = NodeChildProcess.spawn(
      ffmpegCommand(),
      [
        "-nostdin",
        "-v",
        "error",
        "-i",
        videoPath,
        "-vf",
        // Without it the last picture is dropped, such as another window right before Stop.
        `fps=${sampleFps}:eof_action=pass,scale=${DIFF_W}:${DIFF_H},format=gray`,
        "-f",
        "rawvideo",
        "-pix_fmt",
        "gray",
        "pipe:1",
      ],
      {
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
        ...(signal ? { signal, killSignal: "SIGKILL" } : {}),
      },
    );

    const scaleX = sourceWidth / DIFF_W;
    const scaleY = sourceHeight / DIFF_H;
    const changes: Array<ScreenVisualChange> = [];
    let prevFrame: Uint8Array | null = null;
    let carry: Buffer = Buffer.alloc(0);
    let frameIndex = 0;
    let stderr = "";
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill("SIGKILL");
      reject(new Error(`detectVisualChanges timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    const processFrame = (cur: Uint8Array) => {
      if (prevFrame !== null) {
        let changedCount = 0;
        let minX = DIFF_W;
        let maxX = 0;
        let minY = DIFF_H;
        let maxY = 0;
        for (let y = 0; y < DIFF_H; y += 1) {
          const row = y * DIFF_W;
          for (let x = 0; x < DIFF_W; x += 1) {
            const idx = row + x;
            if (Math.abs(cur[idx]! - prevFrame[idx]!) > DIFF_PIXEL_THRESHOLD) {
              changedCount += 1;
              if (x < minX) minX = x;
              if (x > maxX) maxX = x;
              if (y < minY) minY = y;
              if (y > maxY) maxY = y;
            }
          }
        }
        const ratio = changedCount / DIFF_FRAME_BYTES;
        if (ratio >= DIFF_MIN_RATIO && maxX >= minX && maxY >= minY) {
          changes.push({
            tMs: Math.round((frameIndex * 1000) / sampleFps),
            ratio: Math.round(ratio * 10_000) / 10_000,
            bbox: {
              x: Math.round(minX * scaleX),
              y: Math.round(minY * scaleY),
              width: Math.max(1, Math.round((maxX - minX) * scaleX)),
              height: Math.max(1, Math.round((maxY - minY) * scaleY)),
            },
          });
        }
      }
      prevFrame = new Uint8Array(cur);
      frameIndex += 1;
    };

    child.stdout.on("data", (chunk: Buffer) => {
      carry = carry.length === 0 ? chunk : Buffer.concat([carry, chunk]);
      let offset = 0;
      while (offset + DIFF_FRAME_BYTES <= carry.length) {
        processFrame(carry.subarray(offset, offset + DIFF_FRAME_BYTES));
        offset += DIFF_FRAME_BYTES;
      }
      carry = offset > 0 ? Buffer.from(carry.subarray(offset)) : carry;
    });

    child.stderr.on("data", (chunk: Buffer) => {
      if (stderr.length < 4096) stderr += chunk.toString("utf8");
    });

    child.on("error", (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });

    child.on("close", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (code !== 0 && changes.length === 0 && frameIndex === 0) {
        reject(new Error(`ffmpeg visual scan failed (${code}): ${stderr.trim()}`));
        return;
      }
      resolve(changes);
    });
  });
}

/** Extracts 16 kHz mono signed-16-bit PCM bytes from a video for `SpeechService`. */
export async function extractAudioPcm16(
  mediaPath: string,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  const args = ["-v", "error", "-i", mediaPath, "-vn", "-ac", "1", "-ar", "16000"];
  const res = await runFfmpeg([...args, "-f", "s16le", "pipe:1"], 120_000, signal);
  if (res.code !== 0) {
    throw new Error(`ffmpeg audio extraction failed (${res.code}): ${res.stderr.trim()}`);
  }
  return new Uint8Array(res.stdout.buffer, res.stdout.byteOffset, res.stdout.byteLength);
}

/** Cuts a video to `[trimStartMs, trimEndMs]` on CPU, at about the data rate it already had. */
export async function trimVideoFile(
  inputPath: string,
  outputPath: string,
  trimStartMs: number,
  trimEndMs: number | null,
  options: { readonly durationMs?: number; readonly signal?: AbortSignal } = {},
): Promise<void> {
  const probe = await probeVideo(inputPath, options.signal);
  const durationMs = probe.durationMs || options.durationMs || 0;
  const args: Array<string> = ["-y", "-v", "error"];
  if (trimStartMs > 0) args.push("-ss", (trimStartMs / 1000).toFixed(3));
  args.push("-i", inputPath);
  if (trimEndMs !== null && trimEndMs > trimStartMs) {
    args.push("-t", ((trimEndMs - trimStartMs) / 1000).toFixed(3));
  }
  args.push("-vf", fixedSize(probe.width, probe.height));
  args.push("-c:v", "libx264", "-preset", "veryfast", "-crf", "24", "-pix_fmt", "yuv420p");
  if (durationMs > 0) {
    const kbps = Math.max(150, Math.ceil((NodeFS.statSync(inputPath).size * 8) / durationMs));
    args.push("-maxrate", `${kbps}k`, "-bufsize", `${kbps * 2}k`);
  }
  args.push("-c:a", "aac", "-b:a", "64k", "-movflags", "+faststart", outputPath);
  const res = await runFfmpeg(args, Math.max(180_000, durationMs * 2), options.signal);
  if (res.code !== 0) {
    throw new Error(`ffmpeg trim failed (${res.code}): ${res.stderr.trim()}`);
  }
}

/** The pictures only: the person's voice never leaves this computer. */
export async function copyVideoWithoutSound(
  inputPath: string,
  outputPath: string,
  signal?: AbortSignal,
): Promise<void> {
  const res = await runFfmpeg(
    ["-y", "-v", "error", "-i", inputPath, "-map", "0:v:0", "-c", "copy", outputPath],
    60_000,
    signal,
  );
  if (res.code !== 0) {
    throw new Error(`ffmpeg silent copy failed (${res.code}): ${res.stderr.trim()}`);
  }
}

const SCREEN_ATTACHMENT_SAFE_MAX_BYTES = 48 * 1024 * 1024;

/**
 * Ensures the final chat video attachment fits within the normal 50 MB attachment limit without
 * raising global attachment ceilings. Re-encodes on CPU only when the video exceeds `maxBytes`.
 */
export async function ensureVideoUnderMaxBytes(
  inputPath: string,
  outputPath: string,
  durationMs: number,
  maxBytes = SCREEN_ATTACHMENT_SAFE_MAX_BYTES,
  signal?: AbortSignal,
): Promise<string> {
  const currentBytes = NodeFS.statSync(inputPath).size;
  if (currentBytes <= maxBytes) return inputPath;
  const probe = await probeVideo(inputPath, signal);
  const durationSec = Math.max(1, durationMs / 1000);
  // Leave headroom for container overhead and 64 kbps audio.
  const totalKbps = Math.floor((maxBytes * 0.92 * 8) / durationSec / 1000);
  const videoKbps = Math.max(120, totalKbps - 64);
  const args = ["-y", "-v", "error", "-i", inputPath];
  args.push("-vf", `${fixedSize(probe.width, probe.height, 1280)},fps=12`);
  args.push("-c:v", "libx264", "-preset", "ultrafast", "-b:v", `${videoKbps}k`);
  args.push("-maxrate", `${videoKbps}k`, "-bufsize", `${videoKbps * 2}k`, "-pix_fmt", "yuv420p");
  args.push("-c:a", "aac", "-b:a", "64k", "-movflags", "+faststart", outputPath);
  const res = await runFfmpeg(args, Math.max(240_000, durationMs * 2), signal);
  if (res.code !== 0) {
    throw new Error(`ffmpeg size reduction failed (${res.code}): ${res.stderr.trim()}`);
  }
  return outputPath;
}

function blendPixel(
  rgba: Uint8Array,
  width: number,
  height: number,
  x: number,
  y: number,
  color: readonly [number, number, number],
  alpha: number,
): void {
  if (x < 0 || y < 0 || x >= width || y >= height || alpha <= 0) return;
  const idx = (y * width + x) * 4;
  const a = Math.min(1, alpha);
  const inv = 1 - a;
  rgba[idx] = Math.round(color[0] * a + rgba[idx]! * inv);
  rgba[idx + 1] = Math.round(color[1] * a + rgba[idx + 1]! * inv);
  rgba[idx + 2] = Math.round(color[2] * a + rgba[idx + 2]! * inv);
  rgba[idx + 3] = 255;
}

function drawRing(
  rgba: Uint8Array,
  width: number,
  height: number,
  cx: number,
  cy: number,
  radius: number,
  strokeWidth: number,
  color: readonly [number, number, number],
  strokeAlpha: number,
  fillAlpha = 0,
): void {
  const half = strokeWidth / 2;
  const outer = radius + half + 1;
  const x0 = Math.max(0, Math.floor(cx - outer));
  const x1 = Math.min(width - 1, Math.ceil(cx + outer));
  const y0 = Math.max(0, Math.floor(cy - outer));
  const y1 = Math.min(height - 1, Math.ceil(cy + outer));

  for (let y = y0; y <= y1; y += 1) {
    const dy = y - cy;
    for (let x = x0; x <= x1; x += 1) {
      const dist = Math.hypot(x - cx, dy);
      if (fillAlpha > 0 && dist < radius - half) {
        blendPixel(rgba, width, height, x, y, color, fillAlpha);
      }
      const edgeDist = Math.abs(dist - radius);
      if (edgeDist <= half + 0.75) {
        const cov = Math.max(0, Math.min(1, half + 0.75 - edgeDist));
        blendPixel(rgba, width, height, x, y, color, strokeAlpha * cov);
      }
    }
  }
}

function drawRoundedRect(
  rgba: Uint8Array,
  width: number,
  height: number,
  rect: JocaScreenElementBounds,
  pad: number,
  cornerRadius: number,
  strokeWidth: number,
  color: readonly [number, number, number],
  strokeAlpha: number,
  fillAlpha: number,
): void {
  const rx0 = rect.x - pad;
  const ry0 = rect.y - pad;
  const rx1 = rect.x + rect.width + pad;
  const ry1 = rect.y + rect.height + pad;
  const cx = (rx0 + rx1) / 2;
  const cy = (ry0 + ry1) / 2;
  const hx = Math.max(1, (rx1 - rx0) / 2);
  const hy = Math.max(1, (ry1 - ry0) / 2);
  const r = Math.min(cornerRadius, hx, hy);
  const half = strokeWidth / 2;

  const x0 = Math.max(0, Math.floor(rx0 - strokeWidth - 1));
  const x1 = Math.min(width - 1, Math.ceil(rx1 + strokeWidth + 1));
  const y0 = Math.max(0, Math.floor(ry0 - strokeWidth - 1));
  const y1 = Math.min(height - 1, Math.ceil(ry1 + strokeWidth + 1));

  for (let y = y0; y <= y1; y += 1) {
    const qy = Math.abs(y - cy) - (hy - r);
    for (let x = x0; x <= x1; x += 1) {
      const qx = Math.abs(x - cx) - (hx - r);
      const sd = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
      if (fillAlpha > 0 && sd < -half) {
        blendPixel(rgba, width, height, x, y, color, fillAlpha);
      }
      const edgeDist = Math.abs(sd);
      if (edgeDist <= half + 0.75) {
        const cov = Math.max(0, Math.min(1, half + 0.75 - edgeDist));
        blendPixel(rgba, width, height, x, y, color, strokeAlpha * cov);
      }
    }
  }
}

function annotateRgbaFrame(
  rawRgba: Uint8Array,
  width: number,
  height: number,
  x: number,
  y: number,
  clicked: boolean,
  bounds: JocaScreenElementBounds | null,
  closeup: boolean,
): Uint8Array {
  const out = new Uint8Array(rawRgba);
  if (bounds) {
    drawRoundedRect(
      out,
      width,
      height,
      bounds,
      closeup ? 5 : 4,
      6,
      2,
      BRAND_ORANGE,
      0.92,
      closeup ? 0.05 : 0.09,
    );
  }
  if (closeup) {
    // Exterior discreet ring on closeup so small text under cursor remains completely legible.
    drawRing(out, width, height, x, y, clicked ? 26 : 22, 2, BRAND_ORANGE, 0.75, 0);
  } else {
    const r = clicked ? 24 : 20;
    drawRing(out, width, height, x, y, r + 2, 3, WHITE, 0.9, 0);
    drawRing(out, width, height, x, y, r, 3, BRAND_ORANGE, 1.0, clicked ? 0.09 : 0.06);
    if (clicked) {
      drawRing(out, width, height, x, y, r + 10, 2, BRAND_ORANGE, 0.58, 0);
    }
  }
  return out;
}

function cropRgbaRegion(
  rawRgba: Uint8Array,
  width: number,
  height: number,
  x: number,
  y: number,
  bounds: JocaScreenElementBounds | null,
  cropW = 480,
  cropH = 300,
): {
  readonly rgba: Uint8Array;
  readonly width: number;
  readonly height: number;
  readonly x0: number;
  readonly y0: number;
} {
  const targetW = Math.min(width, cropW);
  const targetH = Math.min(height, cropH);
  let cx = x;
  let cy = y;
  if (bounds && bounds.width <= targetW - 60 && bounds.height <= targetH - 60) {
    cx = Math.round((x + bounds.x + bounds.width / 2) / 2);
    cy = Math.round((y + bounds.y + bounds.height / 2) / 2);
  }
  const x0 = Math.max(0, Math.min(width - targetW, Math.round(cx - targetW / 2)));
  const y0 = Math.max(0, Math.min(height - targetH, Math.round(cy - targetH / 2)));
  const sub = new Uint8Array(targetW * targetH * 4);
  for (let row = 0; row < targetH; row += 1) {
    const srcStart = ((y0 + row) * width + x0) * 4;
    const dstStart = row * targetW * 4;
    sub.set(rawRgba.subarray(srcStart, srcStart + targetW * 4), dstStart);
  }
  return { rgba: sub, width: targetW, height: targetH, x0, y0 };
}

/**
 * How far back to look for the picture that was on screen: a still screen may add none for a while.
 * Further back takes longer to read, so it comes only when nearer has none.
 */
const FRAME_LOOKBACKS_MS = [3000, 30_000, Number.POSITIVE_INFINITY];

/** What was on screen at that moment, or the last picture there is when the video ends before. */
async function extractFrameRgba(
  videoPath: string,
  width: number,
  height: number,
  timestampMs: number,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  const expectedBytes = width * height * 4;
  const size = `scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:-1:-1`;
  // Seeking to the moment itself gives the next picture, which may already be another window.
  const looks = new Set(FRAME_LOOKBACKS_MS.map((back) => Math.min(timestampMs, back)));
  for (const back of looks) {
    const seconds = (ms: number) => (ms / 1000).toFixed(3);
    // Pictures after the moment are left out, so that with none before it the next look goes further.
    // From the start there is no further: the first picture is the one to show.
    const until = back < timestampMs ? `trim=end=${seconds(back + 34)},` : "";
    const res = await runFfmpeg(
      [
        "-v",
        "error",
        "-ss",
        seconds(timestampMs - back),
        "-i",
        videoPath,
        "-vf",
        `${until}fps=15:start_time=0,tpad=stop=-1:stop_mode=clone,trim=start=${seconds(back)},${size}`,
        "-frames:v",
        "1",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgba",
        "pipe:1",
      ],
      60_000,
      signal,
    );
    if (res.code === 0 && res.stdout.byteLength >= expectedBytes) {
      return new Uint8Array(res.stdout.buffer, res.stdout.byteOffset, expectedBytes);
    }
  }
  throw new Error(`Could not extract video frame at ${timestampMs}ms from ${videoPath}`);
}

async function encodeRgbaToJpeg(
  rgba: Uint8Array,
  width: number,
  height: number,
  outPath: string,
  qscale: number,
  signal?: AbortSignal,
): Promise<number> {
  NodeFS.mkdirSync(NodePath.dirname(outPath), { recursive: true });
  const res = await runFfmpeg(
    [
      "-y",
      "-v",
      "error",
      "-f",
      "rawvideo",
      "-pix_fmt",
      "rgba",
      "-s",
      `${width}x${height}`,
      "-i",
      "pipe:0",
      "-frames:v",
      "1",
      "-q:v",
      String(qscale),
      outPath,
    ],
    20_000,
    signal,
    rgba,
  );
  if (res.code !== 0) {
    throw new Error(`ffmpeg JPEG encode failed (${res.code}): ${res.stderr.trim()}`);
  }
  return NodeFS.statSync(outPath).size;
}

/**
 * Always cuts JPEGs directly from the original video in full quality: the whole screen and, when
 * the mouse was followed, a closeup, both with the cursor marker (#f97316) and element bounds.
 */
export async function extractAndAnnotateMomentImages(input: {
  readonly videoPath: string;
  readonly width: number;
  readonly height: number;
  readonly timestampMs: number;
  readonly cursor: { readonly x: number; readonly y: number; readonly clique: boolean } | null;
  readonly bounds: JocaScreenElementBounds | null;
  readonly fullOutPath: string;
  readonly cropOutPath: string;
  readonly signal?: AbortSignal | undefined;
}): Promise<{ readonly inteira: JocaScreenImageFile; readonly perto?: JocaScreenImageFile }> {
  const { cursor } = input;
  const rawRgba = await extractFrameRgba(
    input.videoPath,
    input.width,
    input.height,
    input.timestampMs,
    input.signal,
  );

  const fullRgba = cursor
    ? annotateRgbaFrame(
        rawRgba,
        input.width,
        input.height,
        cursor.x,
        cursor.y,
        cursor.clique,
        input.bounds,
        false,
      )
    : rawRgba;
  const fullBytes = await encodeRgbaToJpeg(
    fullRgba,
    input.width,
    input.height,
    input.fullOutPath,
    4,
    input.signal,
  );
  const inteira = {
    path: input.fullOutPath.replaceAll("\\", "/"),
    mimeType: "image/jpeg",
    largura: input.width,
    altura: input.height,
    bytes: fullBytes,
  };
  if (!cursor) return { inteira };

  const cropped = cropRgbaRegion(
    rawRgba,
    input.width,
    input.height,
    cursor.x,
    cursor.y,
    input.bounds,
  );
  const relBounds = input.bounds
    ? {
        x: input.bounds.x - cropped.x0,
        y: input.bounds.y - cropped.y0,
        width: input.bounds.width,
        height: input.bounds.height,
      }
    : null;
  const cropRgba = annotateRgbaFrame(
    cropped.rgba,
    cropped.width,
    cropped.height,
    cursor.x - cropped.x0,
    cursor.y - cropped.y0,
    cursor.clique,
    relBounds,
    true,
  );
  const cropBytes = await encodeRgbaToJpeg(
    cropRgba,
    cropped.width,
    cropped.height,
    input.cropOutPath,
    3,
    input.signal,
  );

  return {
    inteira,
    perto: {
      path: input.cropOutPath.replaceAll("\\", "/"),
      mimeType: "image/jpeg",
      largura: cropped.width,
      altura: cropped.height,
      bytes: cropBytes,
    },
  };
}
