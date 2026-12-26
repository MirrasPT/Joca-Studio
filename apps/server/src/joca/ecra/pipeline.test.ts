// oxlint-disable effecttsgo/node-builtin-import -- spawns ffmpeg to create temporary test videos on CPU
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import {
  JocaScreenRecordingMessage,
  type JocaScreenTimeline,
  type JocaScreenTranscriptWord,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { runScreenRecordingPipeline } from "./JocaEcra.ts";
import { detectVisualChanges, isFfmpegAvailable } from "./video.ts";

const decodeUnifiedMessage = Schema.decodeUnknownSync(JocaScreenRecordingMessage);
const tempDirs: Array<string> = [];

const hasFfmpeg = await isFfmpegAvailable();

function makeTempDir(prefix: string): string {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    NodeFS.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("joca/ecra end-to-end video pipeline (CPU only)", () => {
  it.skipIf(!hasFfmpeg)(
    "runs local pipeline on a synthetic recording, extracts full+closeup JPEGs, and trims cleanly",
    async () => {
      const tmp = makeTempDir("joca-ecra-e2e-");
      const videoPath = NodePath.join(tmp, "test.mp4");

      // Generate a 10 s 1280x720 @ 15 fps H.264 video with a clear visual flash at t=5s..7s (CPU only).
      const gen = NodeChildProcess.spawnSync(
        "ffmpeg",
        [
          "-y",
          "-v",
          "error",
          "-f",
          "lavfi",
          "-i",
          "color=c=0x1e293b:s=1280x720:r=15:d=10",
          "-f",
          "lavfi",
          "-i",
          "anullsrc=r=16000:cl=mono:d=10",
          "-vf",
          "drawbox=x=400:y=220:w=480:h=120:color=0xdc2626@1.0:t=fill:enable='between(t,5,7)'",
          "-c:v",
          "libx264",
          "-preset",
          "ultrafast",
          "-pix_fmt",
          "yuv420p",
          "-c:a",
          "aac",
          "-shortest",
          videoPath,
        ],
        { encoding: "utf8" },
      );
      expect(gen.status).toBe(0);

      const timeline: JocaScreenTimeline = {
        width: 1280,
        height: 720,
        durationMs: 10_000,
        appName: "Joca Browser",
        windowTitle: "Página de teste — exemplo.pt",
        samples: [
          { tMs: 1000, x: 100, y: 100, element: null },
          {
            tMs: 5200,
            x: 640,
            y: 280,
            element: {
              selector: "#toast-erro",
              role: "alert",
              text: "Erro 502",
              bounds: { x: 400, y: 220, width: 480, height: 120 },
            },
          },
          {
            tMs: 5800,
            x: 642,
            y: 282,
            element: {
              selector: "#toast-erro",
              role: "alert",
              text: "Erro 502",
              bounds: { x: 400, y: 220, width: 480, height: 120 },
            },
          },
        ],
        clicks: [
          {
            tMs: 5400,
            x: 640,
            y: 280,
            button: "left",
            element: { selector: "#toast-erro", role: "alert", text: "Erro 502" },
          },
        ],
      };

      const words: ReadonlyArray<JocaScreenTranscriptWord> = [
        { palavra: "Olha", t0Ms: 4800, t1Ms: 5000 },
        { palavra: "aqui", t0Ms: 5300, t1Ms: 5600 },
        { palavra: "este", t0Ms: 5700, t1Ms: 5900 },
        { palavra: "erro.", t0Ms: 6000, t1Ms: 6400 },
      ];

      const out = await runScreenRecordingPipeline({
        recordingId: "rec_e2e_1",
        videoPath,
        timeline,
        policy: "local",
        workDir: NodePath.join(tmp, "work"),
        geminiApiKey: "must-never-be-used",
        antigravityAvailable: true,
        transcribePcm16: async () => ({
          text: "Olha aqui este erro.",
          words,
          modelLabel: "test-stt",
        }),
      });

      const validated = decodeUnifiedMessage(out.message);
      expect(validated.versao).toBe(1);
      expect(validated.via).toBe("local");
      expect(validated.momentos.length).toBeGreaterThanOrEqual(1);
      const m0 = validated.momentos[0]!;
      expect(NodeFS.existsSync(m0.imagens.inteira.path)).toBe(true);
      expect(NodeFS.existsSync(m0.imagens.perto!.path)).toBe(true);
      expect(m0.imagens.inteira.largura).toBe(1280);
      expect(m0.imagens.inteira.altura).toBe(720);
      expect(m0.imagens.perto!.largura).toBe(480);
      expect(m0.imagens.perto!.altura).toBe(300);
      expect(m0.imagens.inteira.bytes).toBeGreaterThan(2000);
      expect(m0.imagens.perto!.bytes).toBeGreaterThan(1000);

      // Verify start/end trim shifts duration & preserves video validity.
      const trimmedOut = await runScreenRecordingPipeline({
        recordingId: "rec_e2e_trim",
        videoPath,
        timeline,
        policy: "local",
        trimStartMs: 2000,
        trimEndMs: 8000,
        workDir: NodePath.join(tmp, "work_trim"),
        geminiApiKey: null,
        antigravityAvailable: false,
        transcribePcm16: async () => ({
          text: "Olha aqui este erro.",
          words: words.map((w) => ({
            ...w,
            t0Ms: Math.max(0, w.t0Ms - 2000),
            t1Ms: Math.max(0, w.t1Ms - 2000),
          })),
          modelLabel: "test-stt",
        }),
      });
      expect(trimmedOut.message.gravacao.duracaoMs).toBeGreaterThanOrEqual(5500);
      expect(trimmedOut.message.gravacao.duracaoMs).toBeLessThanOrEqual(6500);
    },
  );

  it.skipIf(!hasFfmpeg)(
    "scans a 10-minute (600 s) video at 2 FPS in O(1) bounded memory",
    async () => {
      const tmp = makeTempDir("joca-ecra-10min-");
      const longVideo = NodePath.join(tmp, "ten_min.mp4");

      // Fast CPU-only 10-minute 320x180 @ 5fps synthetic video with 2 distinct visual events.
      const gen = NodeChildProcess.spawnSync(
        "ffmpeg",
        [
          "-y",
          "-v",
          "error",
          "-f",
          "lavfi",
          "-i",
          "color=c=0x0f172a:s=320x180:r=5:d=600",
          "-vf",
          "drawbox=x=20:y=20:w=280:h=140:color=0xf97316@1.0:t=fill:enable='between(t,120,124)+between(t,480,484)'",
          "-c:v",
          "libx264",
          "-preset",
          "ultrafast",
          "-crf",
          "35",
          "-pix_fmt",
          "yuv420p",
          longVideo,
        ],
        { encoding: "utf8" },
      );
      expect(gen.status).toBe(0);

      const heapBefore = process.memoryUsage().heapUsed;
      const changes = await detectVisualChanges(longVideo, 1280, 720, 2.0);
      const heapAfter = process.memoryUsage().heapUsed;
      const heapDeltaMb = (heapAfter - heapBefore) / (1024 * 1024);

      // Must detect the visual transitions around 120s and 480s without retaining 1200 frames in heap.
      expect(changes.some((c) => Math.abs(c.tMs - 120_000) <= 2000)).toBe(true);
      expect(changes.some((c) => Math.abs(c.tMs - 480_000) <= 2000)).toBe(true);
      expect(heapDeltaMb).toBeLessThan(30);
    },
  );
});
