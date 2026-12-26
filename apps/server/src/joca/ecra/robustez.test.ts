// oxlint-disable effecttsgo/node-builtin-import -- builds real videos with ffmpeg and inspects the files the pipeline leaves
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import type { JocaScreenTimeline, JocaScreenTranscriptWord } from "@t3tools/contracts";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { runScreenRecordingPipeline } from "./JocaEcra.ts";
import { isFfmpegAvailable, probeVideo, trimVideoFile } from "./video.ts";

const temp: Array<string> = [];
const hasFfmpeg = await isFfmpegAvailable();
const folder = () => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "joca-ecra-robusto-"));
  temp.push(dir);
  return dir;
};
afterEach(() => {
  vi.unstubAllEnvs();
  for (const dir of temp.splice(0)) NodeFS.rmSync(dir, { recursive: true, force: true });
});

function ffmpeg(...args: ReadonlyArray<string>): void {
  const run = NodeChildProcess.spawnSync("ffmpeg", ["-y", "-v", "error", ...args], {
    encoding: "utf8",
  });
  expect(run.stderr).toBe("");
}
const silence = (seconds: number) => ["-f", "lavfi", "-i", `anullsrc=r=16000:cl=mono:d=${seconds}`];
const picture = (graph: string) => ["-f", "lavfi", "-i", graph];
const h264 = ["-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac"];

const timeline = (over: Partial<JocaScreenTimeline>): JocaScreenTimeline => ({
  width: 640,
  height: 360,
  durationMs: 6000,
  samples: [],
  clicks: [],
  ...over,
});
const click = (tMs: number, x = 200, y = 150) => ({ tMs, x, y, button: "left" as const });

type Input = Parameters<typeof runScreenRecordingPipeline>[0];
const run = (input: Pick<Input, "videoPath" | "timeline"> & Partial<Input>) =>
  runScreenRecordingPipeline({
    recordingId: "rec",
    policy: "local",
    workDir: NodePath.join(NodePath.dirname(input.videoPath), "work"),
    geminiApiKey: null,
    antigravityAvailable: false,
    transcribePcm16: async () => ({ text: "", words: [], modelLabel: "test" }),
    ...input,
  });

/** Answers like the Gemini API and keeps the bytes it was sent. */
function fakeGemini(answer: unknown) {
  const uploads: Array<Uint8Array> = [];
  const prompts: Array<string> = [];
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    if (url.endsWith("/upload/v1beta/files"))
      return new Response("", { headers: { "x-goog-upload-url": "https://exemplo.pt/upload" } });
    if (url === "https://exemplo.pt/upload") {
      uploads.push(init!.body as Uint8Array);
      return Response.json({ file: { name: "files/a", uri: "u", state: "ACTIVE" } });
    }
    if (init?.method === "DELETE") return new Response("");
    prompts.push(String(init?.body));
    return Response.json({ output_text: JSON.stringify(answer) });
  }) as unknown as typeof fetch;
  return { uploads, prompts, deps: { fetchImpl, sleep: async () => undefined } };
}

// oxlint-disable-next-line t3code/no-test-timeout-or-unreasoned-skip -- encodes real videos on the CPU
describe("joca/ecra keeps a recording usable", { timeout: 120_000 }, () => {
  it.skipIf(!hasFfmpeg)(
    "cuts pictures at full size even when the video has to be compressed",
    async () => {
      const videoPath = NodePath.join(folder(), "big.mp4");
      ffmpeg(
        ...picture("testsrc2=size=1920x1080:rate=15:duration=2,noise=alls=90:allf=t"),
        ...silence(2),
        ...h264,
        "-crf",
        "1",
        "-shortest",
        videoPath,
      );
      expect(NodeFS.statSync(videoPath).size).toBeGreaterThan(48 * 1024 * 1024);
      const out = await run({
        videoPath,
        timeline: timeline({
          width: 1920,
          height: 1080,
          durationMs: 2000,
          samples: [{ tMs: 1000, x: 900, y: 500 }],
          clicks: [click(1000, 900, 500)],
        }),
      });
      expect(NodeFS.statSync(out.finalVideoPath).size).toBeLessThan(48 * 1024 * 1024);
      expect(out.message.momentos[0]?.imagens.inteira.largura).toBe(1920);
      expect(NodeFS.statSync(out.message.momentos[0]!.imagens.inteira.path).size).toBeGreaterThan(
        0,
      );
    },
  );

  it.skipIf(!hasFfmpeg)("does not make a video grow when it is cut", async () => {
    const dir = folder();
    const videoPath = NodePath.join(dir, "source.mp4");
    const cut = NodePath.join(dir, "cut.mp4");
    ffmpeg(
      ...picture("testsrc2=size=1920x1080:rate=15:duration=12,scroll=horizontal=0.01"),
      ...silence(12),
      ...h264,
      "-preset",
      "veryfast",
      "-b:v",
      "500k",
      "-maxrate",
      "500k",
      "-bufsize",
      "1000k",
      videoPath,
    );
    await trimVideoFile(videoPath, cut, 1000, 11_000);
    const rate = (file: string, seconds: number) => NodeFS.statSync(file).size / seconds;
    expect(rate(cut, 10)).toBeLessThan(rate(videoPath, 12) * 1.35);
  });

  it.skipIf(!hasFfmpeg)("cuts a video with an odd size", async () => {
    const dir = folder();
    const videoPath = NodePath.join(dir, "odd.webm");
    const cut = NodePath.join(dir, "cut.mp4");
    ffmpeg(
      ...picture("testsrc=size=641x361:rate=15:duration=2,format=yuv420p"),
      "-c:v",
      "libvpx",
      videoPath,
    );
    expect(await probeVideo(videoPath)).toMatchObject({ width: 641, height: 361 });
    await trimVideoFile(videoPath, cut, 500, 1500);
    expect(await probeVideo(cut)).toMatchObject({ width: 640, height: 360 });
  });

  it.skipIf(!hasFfmpeg)("uses the last picture there is when a moment falls after it", async () => {
    const videoPath = NodePath.join(folder(), "still.mp4");
    ffmpeg(
      ...picture("testsrc2=size=640x360:rate=15:duration=4"),
      ...silence(6),
      ...h264,
      videoPath,
    );
    const out = await run({
      videoPath,
      timeline: timeline({
        samples: [{ tMs: 5000, x: 200, y: 150 }],
        clicks: [click(1000), click(5500, 400, 300)],
      }),
    });
    expect(out.message.momentos.map((m) => m.timestampMs)).toEqual([1120, 5620]);
  });

  it.skipIf(!hasFfmpeg)("sends Google a copy of the video without sound", async () => {
    const dir = folder();
    const videoPath = NodePath.join(dir, "voice.mp4");
    ffmpeg(
      ...picture("testsrc2=size=640x360:rate=15:duration=6"),
      ...silence(6),
      ...h264,
      videoPath,
    );
    const gemini = fakeGemini({
      texto_corrigido: "Olha.",
      momentos: [{ timestamp_ms: 2000, motivo: "clique", descricao: "Botão" }],
    });
    const out = await run({
      videoPath,
      timeline: timeline({}),
      policy: "gemini-if-connected",
      geminiApiKey: "test",
      modelDeps: gemini.deps,
    });
    expect(out.message.via).toBe("gemini");
    const sent = NodePath.join(dir, "sent.mp4");
    NodeFS.writeFileSync(sent, gemini.uploads[0]!);
    expect(await probeVideo(sent)).toMatchObject({ hasAudio: false, width: 640 });
    expect((await probeVideo(out.finalVideoPath)).hasAudio).toBe(true);
  });

  it.skipIf(!hasFfmpeg)(
    "never calls a model for an attempt that was abandoned while transcribing",
    async () => {
      const videoPath = NodePath.join(folder(), "voice.mp4");
      ffmpeg(
        ...picture("testsrc2=size=640x360:rate=15:duration=2"),
        ...silence(2),
        ...h264,
        videoPath,
      );
      const fetchImpl = vi.fn(async () => new Response("", { status: 500 }));
      const attempt = new AbortController();
      const input = {
        videoPath,
        timeline: timeline({ durationMs: 2000 }),
        policy: "gemini-if-connected" as const,
        geminiApiKey: "test",
        signal: attempt.signal,
        modelDeps: { fetchImpl: fetchImpl as unknown as typeof fetch },
        transcribePcm16: async () => {
          attempt.abort();
          return { text: "Olha", words: [], modelLabel: "test" };
        },
      };
      await expect(run(input)).rejects.toThrow();
      expect(fetchImpl).not.toHaveBeenCalled();
    },
  );

  it.skipIf(!hasFfmpeg)(
    "stops before sending when the voice could not be turned into text",
    async () => {
      const videoPath = NodePath.join(folder(), "voice.mp4");
      ffmpeg(
        ...picture("testsrc2=size=640x360:rate=15:duration=2"),
        ...silence(2),
        ...h264,
        videoPath,
      );
      const input = {
        videoPath,
        timeline: timeline({ durationMs: 2000 }),
        transcribePcm16: () => Promise.reject(new Error("no model")),
      };
      await expect(run(input)).rejects.toMatchObject({ reason: "transcription" });
      const without = await run({ ...input, allowWithoutTranscript: true });
      expect(without.message.transcricao.texto).toBe("");
    },
  );

  it.skipIf(!hasFfmpeg)(
    "puts the corrected text in the chat, still tied to its moments in the video",
    async () => {
      const videoPath = NodePath.join(folder(), "voice.mp4");
      ffmpeg(
        ...picture("testsrc2=size=640x360:rate=15:duration=6"),
        ...silence(6),
        ...h264,
        videoPath,
      );
      const words: ReadonlyArray<JocaScreenTranscriptWord> = [
        { palavra: "Abre", t0Ms: 500, t1Ms: 800 },
        { palavra: "o", t0Ms: 850, t1Ms: 900 },
        { palavra: "guita", t0Ms: 950, t1Ms: 1300 },
        { palavra: "ube.", t0Ms: 1300, t1Ms: 1600 },
        { palavra: "Está", t0Ms: 4000, t1Ms: 4200 },
        { palavra: "mal.", t0Ms: 4300, t1Ms: 4600 },
      ];
      const out = await run({
        videoPath,
        timeline: timeline({}),
        editedTranscript: "Abre o GitHub. Está mal.",
        transcribePcm16: async () => ({
          text: "Abre o guita ube. Está mal.",
          words,
          modelLabel: "test",
        }),
      });
      expect(out.message.transcricao.segmentos.map((s) => [s.t0Ms, s.texto])).toEqual([
        [500, "Abre o GitHub."],
        [4000, "Está mal."],
      ]);
      expect(out.message.mensagemChat.textoComMarcas).toContain("GitHub");
      expect(out.message.mensagemChat.textoComMarcas).not.toContain("guita");
    },
  );

  it.skipIf(!hasFfmpeg)(
    "keeps the 20 strongest moments, spread over the recording, and says some were left out",
    async () => {
      const videoPath = NodePath.join(folder(), "long.mp4");
      ffmpeg(...picture("color=c=blue:s=320x180:r=5:d=150"), ...h264, videoPath);
      const at = Array.from({ length: 30 }, (_, i) => 2000 + i * 5000);
      const out = await run({
        videoPath,
        timeline: timeline({
          width: 320,
          height: 180,
          durationMs: 150_000,
          samples: at.map((tMs, i) => ({ tMs, x: 10 + (i % 6) * 50, y: 90 })),
          clicks: at.map((tMs, i) => click(tMs, 10 + (i % 6) * 50, 90)),
        }),
      });
      const kept = out.message.momentos.map((m) => m.timestampMs);
      expect(kept).toHaveLength(20);
      expect(kept.some((t) => t < 30_000) && kept.some((t) => t > 120_000)).toBe(true);
      expect(out.message.mensagemChat.textoComMarcas).toContain("10");
    },
  );

  it.skipIf(!hasFfmpeg)("leaves out a word the cut goes through", async () => {
    const videoPath = NodePath.join(folder(), "voice.mp4");
    ffmpeg(
      ...picture("testsrc2=size=640x360:rate=15:duration=6"),
      ...silence(6),
      ...h264,
      videoPath,
    );
    const words = [
      { palavra: "Olha", t0Ms: 500, t1Ms: 900 },
      { palavra: "tigre", t0Ms: 2800, t1Ms: 3400 },
    ];
    const out = await run({
      videoPath,
      timeline: timeline({}),
      trimEndMs: 3000,
      transcript: { text: "Olha tigre", words },
    });
    expect(out.message.transcricao.texto).toBe("Olha");
  });

  it("without ffmpeg, an end a hair short of the recording is not a cut", async () => {
    const dir = folder();
    const videoPath = NodePath.join(dir, "voice.mp4");
    NodeFS.writeFileSync(videoPath, "video");
    const audioPath = NodePath.join(dir, "voice.pcm");
    NodeFS.writeFileSync(audioPath, Buffer.alloc(32_000 * 6));
    vi.stubEnv("PATH", "");
    vi.stubEnv("Path", "");
    // A video says it is a few milliseconds shorter than the clock that recorded it.
    const out = await run({ videoPath, audioPath, timeline: timeline({}), trimEndMs: 5960 });
    expect(out.finalVideoPath).toBe(videoPath);
  });

  it("without ffmpeg, still gives the chat the whole video and the text", async () => {
    const dir = folder();
    const videoPath = NodePath.join(dir, "voice.webm");
    NodeFS.writeFileSync(videoPath, "video");
    const audioPath = NodePath.join(dir, "voice.pcm");
    NodeFS.writeFileSync(audioPath, Buffer.alloc(32_000 * 6));
    vi.stubEnv("PATH", "");
    vi.stubEnv("Path", "");
    const heard: Array<number> = [];
    const out = await run({
      videoPath,
      audioPath,
      timeline: timeline({ clicks: [click(1000)] }),
      transcribePcm16: async (pcm: Uint8Array) => {
        heard.push(pcm.byteLength);
        return { text: "Olha aqui.", words: [], modelLabel: "test" };
      },
    });
    expect(heard).toEqual([32_000 * 6]);
    expect(out.finalVideoPath).toBe(videoPath);
    expect(out.message.momentos).toEqual([]);
    expect(out.message.mensagemChat.textoComMarcas).toContain("Olha aqui.");
  });
});
