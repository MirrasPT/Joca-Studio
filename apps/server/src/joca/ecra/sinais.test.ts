// oxlint-disable effecttsgo/node-builtin-import -- creates temporary mock MP4 fixture for Gemini upload test
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { JocaScreenTimeline, type JocaScreenTranscriptWord } from "@t3tools/contracts";
import { splitWordsIntoSentences } from "@t3tools/shared/jocaEcraClock";
import * as Schema from "effect/Schema";
import { describe, expect, it, vi } from "vite-plus/test";

import { maybeAnalyzeWithVideoModel, parseVideoModelJson } from "./modelos.ts";
import {
  addMarkedMoments,
  detectDwells,
  limitMoments,
  selectLocalMoments,
  sharpFrameMs,
  snapTimestampToMouse,
  trimScreenTimeline,
  type SelectedScreenMoment,
} from "./sinais.ts";

describe("joca/ecra local signal fusion & model privacy gate", () => {
  it("fuses deictics, clicks, dwells and screen changes while rejecting neutral discourse", () => {
    const words: ReadonlyArray<JocaScreenTranscriptWord> = [
      { palavra: "Isto", t0Ms: 2000, t1Ms: 2200 },
      { palavra: "acontece", t0Ms: 2250, t1Ms: 2600 },
      { palavra: "sempre.", t0Ms: 2650, t1Ms: 3000 },
      { palavra: "Olha", t0Ms: 11000, t1Ms: 11300 },
      { palavra: "aqui", t0Ms: 12000, t1Ms: 12300 },
      { palavra: "no", t0Ms: 12350, t1Ms: 12500 },
      { palavra: "botão", t0Ms: 12550, t1Ms: 12900 },
      { palavra: "Guardar.", t0Ms: 12950, t1Ms: 13400 },
    ];

    const timeline: JocaScreenTimeline = {
      width: 1280,
      height: 720,
      durationMs: 16000,
      appName: "Joca Browser",
      windowTitle: "Teste",
      samples: [
        { tMs: 2000, x: 100, y: 100, element: null },
        { tMs: 2400, x: 300, y: 150, element: null },
        {
          tMs: 11800,
          x: 520,
          y: 340,
          element: { selector: "#btn-guardar", role: "button", text: "Guardar" },
        },
        {
          tMs: 12200,
          x: 522,
          y: 341,
          element: { selector: "#btn-guardar", role: "button", text: "Guardar" },
        },
        {
          tMs: 12700,
          x: 521,
          y: 339,
          element: { selector: "#btn-guardar", role: "button", text: "Guardar" },
        },
      ],
      clicks: [
        {
          tMs: 12100,
          x: 522,
          y: 341,
          button: "left",
          element: { selector: "#btn-guardar", role: "button", text: "Guardar" },
        },
      ],
    };

    const dwells = detectDwells(timeline);
    expect(dwells).toHaveLength(1);

    const moments = selectLocalMoments(words, timeline, dwells, []);
    expect(moments).toHaveLength(1);
    expect(moments[0]!.palavraDeitica).toBe("aqui");
    expect(moments[0]!.motivos).toContain("deitico");
    expect(moments[0]!.motivos).toContain("clique");
    expect(moments[0]!.motivos).toContain("paragem");
  });

  it("snaps 1 FPS video-model timestamp to local cursor landing on element", () => {
    const timeline: JocaScreenTimeline = {
      width: 1280,
      height: 720,
      durationMs: 50_000,
      samples: [
        { tMs: 46_000, x: 400, y: 300, element: null },
        {
          tMs: 46_760,
          x: 980,
          y: 80,
          element: { selector: "#toast-erro", role: "alert", text: "Erro 502" },
        },
      ],
      clicks: [],
    };
    expect(snapTimestampToMouse(timeline, 46_000)).toBe(46_760);
  });

  it("shifts samples and clicks when trimming start and end", () => {
    const timeline: JocaScreenTimeline = {
      width: 1280,
      height: 720,
      durationMs: 20_000,
      samples: [
        { tMs: 1000, x: 10, y: 10 },
        { tMs: 5000, x: 50, y: 50 },
        { tMs: 12000, x: 120, y: 120 },
        { tMs: 18000, x: 180, y: 180 },
      ],
      clicks: [
        { tMs: 2000, x: 20, y: 20 },
        { tMs: 8000, x: 80, y: 80 },
        { tMs: 17000, x: 170, y: 170 },
      ],
    };
    const trimmed = trimScreenTimeline(timeline, 4000, 14000);
    expect(trimmed.durationMs).toBe(10_000);
    expect(trimmed.samples.map((s) => s.tMs)).toEqual([1000, 8000]);
    expect(trimmed.clicks.map((c) => c.tMs)).toEqual([4000]);
  });

  it("splits words into sentences on punctuation or pauses >= 850 ms", () => {
    const words: ReadonlyArray<JocaScreenTranscriptWord> = [
      { palavra: "Olá.", t0Ms: 0, t1Ms: 400 },
      { palavra: "Mostro", t0Ms: 500, t1Ms: 900 },
      { palavra: "isto", t0Ms: 950, t1Ms: 1200 },
      { palavra: "agora", t0Ms: 2500, t1Ms: 2900 },
    ];
    const segments = splitWordsIntoSentences(words);
    expect(segments.map((s) => s.texto)).toEqual(["Olá.", "Mostro isto", "agora"]);
  });

  it("makes ZERO outbound network or Antigravity calls when policy is 'local'", async () => {
    const fetchSpy = vi.fn(() => {
      throw new Error("Network must NEVER be called in local policy!");
    });
    const agySpy = vi.fn(() => {
      throw new Error("Antigravity CLI must NEVER be spawned in local policy!");
    });

    const outcome = await maybeAnalyzeWithVideoModel({
      policy: "local",
      geminiApiKey: "fake-key-must-be-ignored",
      antigravityAvailable: true,
      videoPath: "/does/not/matter.mp4",
      mimeType: "video/mp4",
      words: [],
      timeline: { width: 1280, height: 720, durationMs: 1000, samples: [], clicks: [] },
      deps: {
        fetchImpl: fetchSpy as unknown as typeof fetch,
        runAntigravityCli: agySpy as unknown as never,
      },
    });

    expect(outcome).toEqual({ result: null, fallbackReason: null });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(agySpy).not.toHaveBeenCalled();
  });

  it("uses Gemini File API + Interactions API with frames-only and deletes uploaded file", async () => {
    const tmpDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "joca-ecra-gem-"));
    const videoFile = NodePath.join(tmpDir, "sample.mp4");
    NodeFS.writeFileSync(videoFile, Buffer.from("fake-mp4-bytes"));
    const calls: Array<{ url: string; method: string; body?: string }> = [];

    const mockFetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      calls.push({ url, method, ...(typeof init?.body === "string" ? { body: init.body } : {}) });
      if (url.includes("/upload/v1beta/files")) {
        return new Response("", {
          status: 200,
          headers: { "x-goog-upload-url": "https://upload.example.invalid/session-1" },
        });
      }
      if (url === "https://upload.example.invalid/session-1") {
        return new Response(
          JSON.stringify({
            file: {
              name: "files/abc123",
              uri: "https://generativelanguage.googleapis.com/v1beta/files/abc123",
              state: "ACTIVE",
            },
          }),
          { status: 200 },
        );
      }
      if (url.includes("/v1beta/interactions")) {
        return new Response(
          JSON.stringify({
            output_text: JSON.stringify({
              texto_corrigido: "Olha aqui no botão Guardar.",
              momentos: [
                {
                  timestamp_ms: 12000,
                  palavra_deitica: "aqui",
                  motivo: "deitico",
                  descricao: "Botão Guardar sem estado de carregamento.",
                  frase_associada: "Olha aqui no botão Guardar.",
                },
              ],
            }),
          }),
          { status: 200 },
        );
      }
      if (method === "DELETE" && url.includes("files/abc123")) {
        return new Response("", { status: 200 });
      }
      throw new Error(`Unexpected fetch: ${method} ${url}`);
    });

    try {
      const outcome = await maybeAnalyzeWithVideoModel({
        policy: "gemini-if-connected",
        geminiApiKey: "test-key",
        antigravityAvailable: false,
        videoPath: videoFile,
        mimeType: "video/mp4",
        words: [{ palavra: "aqui", t0Ms: 12000, t1Ms: 12300 }],
        timeline: { width: 1280, height: 720, durationMs: 15000, samples: [], clicks: [] },
        deps: { fetchImpl: mockFetch as unknown as typeof fetch, sleep: async () => undefined },
      });

      expect(outcome.fallbackReason).toBeNull();
      expect(outcome.result?.via).toBe("gemini");
      expect(outcome.result?.moments).toHaveLength(1);
      expect(outcome.result?.textoCorrigido).toBe("Olha aqui no botão Guardar.");

      const analyzeCall = calls.find((c) => c.url.includes("/v1beta/interactions"));
      expect(analyzeCall?.body).toContain('"content_layers":["frames"]');
      expect(calls.some((c) => c.method === "DELETE" && c.url.includes("files/abc123"))).toBe(true);
    } finally {
      NodeFS.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("uses the official Antigravity CLI only when picked, and local signals when it fails", async () => {
    const never = vi.fn();
    const asked = await maybeAnalyzeWithVideoModel({
      policy: "gemini-if-connected",
      geminiApiKey: null,
      antigravityAvailable: true,
      videoPath: "demo.mp4",
      mimeType: "video/mp4",
      words: [],
      timeline: { width: 1280, height: 720, durationMs: 5000, samples: [], clicks: [] },
      deps: { runAntigravityCli: never },
    });
    expect(asked.result).toBeNull();
    expect(never).not.toHaveBeenCalled();

    const videoPath = NodePath.join(
      NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "joca-ecra-agy-")),
      "demo.mp4",
    );
    // Ten minutes of speech do not fit in a Windows command line.
    const words = Array.from({ length: 4000 }, (_, i) => ({
      palavra: "palavra",
      t0Ms: i * 150,
      t1Ms: i * 150 + 100,
    }));
    const okOutcome = await maybeAnalyzeWithVideoModel({
      policy: "antigravity",
      geminiApiKey: null,
      antigravityAvailable: true,
      videoPath,
      mimeType: "video/mp4",
      words,
      timeline: { width: 1280, height: 720, durationMs: 5000, samples: [], clicks: [] },
      deps: {
        runAntigravityCli: async (args) => {
          expect(args).toContain("--output-format");
          expect(args.join(" ").length).toBeLessThan(30_000);
          return {
            code: 0,
            stderr: "",
            stdout: JSON.stringify({
              result: JSON.stringify({
                texto_corrigido: "Texto corrigido.",
                momentos: [
                  {
                    timestamp_ms: 2500,
                    palavra_deitica: "isto",
                    motivo: "deitico",
                    descricao: "Campo desalinhado.",
                  },
                ],
              }),
            }),
          };
        },
      },
    });
    expect(okOutcome.result?.via).toBe("antigravity");
    expect(okOutcome.result?.moments[0]?.timestampMs).toBe(2500);

    const failOutcome = await maybeAnalyzeWithVideoModel({
      policy: "antigravity",
      geminiApiKey: null,
      antigravityAvailable: true,
      videoPath,
      mimeType: "video/mp4",
      words: [],
      timeline: { width: 1280, height: 720, durationMs: 5000, samples: [], clicks: [] },
      deps: {
        runAntigravityCli: async () => ({ code: 1, stdout: "", stderr: "offline" }),
      },
    });
    expect(failOutcome.result).toBeNull();
    expect(failOutcome.fallbackReason).toContain("offline");
    NodeFS.rmSync(NodePath.dirname(videoPath), { recursive: true, force: true });
  });

  it("parses fenced JSON returned by video models", () => {
    const parsed = parseVideoModelJson(
      'Here is the output:\n```json\n{"texto_corrigido":"Ok","momentos":[{"timestamp_ms":1000,"motivo":"clique","descricao":"Botão"}]}\n```',
    );
    expect(parsed.textoCorrigido).toBe("Ok");
    expect(parsed.moments).toHaveLength(1);
  });
});

describe("pointing without clicking, with the samples the tracker really produces", () => {
  const words: ReadonlyArray<JocaScreenTranscriptWord> = [
    { palavra: "Muda", t0Ms: 2600, t1Ms: 2900 },
    { palavra: "isto", t0Ms: 3000, t1Ms: 3200 },
    { palavra: "aqui.", t0Ms: 3250, t1Ms: 3500 },
  ];
  // `rato.ts` samples at 25 Hz; on Windows one in twelve carries the window title, elsewhere none does.
  const recorded = (platform: "windows" | "mac", offset = 0): JocaScreenTimeline => ({
    width: 1280,
    height: 720,
    durationMs: 6000,
    samples: Array.from({ length: 150 }, (_, i) => ({
      tMs: i * 40,
      x: i < 50 ? i * 12 : 600,
      y: i < 50 ? i * 6 : 300,
      ...(platform === "windows" && (i + offset) % 12 === 0
        ? {
            element: { app: "Editor", windowTitle: "Documento", role: "window", text: "Documento" },
          }
        : {}),
    })),
    clicks: [],
  });

  it("gives a moment where the mouse rests, whatever is known about what is under it", () => {
    const all = [
      recorded("mac"),
      ...Array.from({ length: 12 }, (_, offset) => recorded("windows", offset)),
    ];
    for (const timeline of all) {
      const moments = selectLocalMoments(words, timeline, detectDwells(timeline), []);
      expect(moments).toHaveLength(1);
      expect(moments[0]!.motivos).toContain("paragem");
      expect(Math.abs(moments[0]!.timestampMs - 3000)).toBeLessThan(600);
    }
  });

  it("does not take «está» for «esta»", () => {
    const timeline = recorded("mac");
    const said = (palavra: string) =>
      selectLocalMoments(
        [{ palavra, t0Ms: 3000, t1Ms: 3300 }],
        timeline,
        detectDwells(timeline),
        [],
      );
    expect(said("está")).toEqual([]);
    expect(said("esta")).toHaveLength(1);
  });
});

describe("moments the person marked", () => {
  const timeline: JocaScreenTimeline = {
    width: 800,
    height: 600,
    durationMs: 60_000,
    samples: [{ tMs: 40_000, x: 10, y: 20 }],
    clicks: [
      { tMs: 10_000, x: 0, y: 0, mark: true },
      { tMs: 40_000, x: 10, y: 20, mark: true },
    ],
  };
  const chosen = {
    timestampMs: 11_000,
    score: 3,
    motivos: ["deitico" as const],
    palavraDeitica: "aqui",
    frase: "olha aqui",
    descricao: "aqui",
  };

  it("are not clicks, and each gets a picture that is the last to be left out", () => {
    expect(selectLocalMoments([], timeline, [], [])).toEqual([]);
    const moments = addMarkedMoments([chosen], [], timeline);
    expect(moments.map((m) => [m.timestampMs, m.motivos])).toEqual([
      [10_000, ["deitico", "marca"]],
      [40_000, ["marca"]],
    ]);
    const weak = { ...chosen, timestampMs: 50_000 };
    expect(limitMoments([...moments, weak], 60_000, 2)).toEqual(moments);
  });

  it("keeps every marked moment, even many together, before any other", () => {
    const moment = (timestampMs: number, marked: boolean): SelectedScreenMoment => ({
      timestampMs,
      score: marked ? 10 : 5,
      motivos: [marked ? "marca" : "clique"],
      palavraDeitica: null,
      frase: "",
      descricao: "",
    });
    const marks = Array.from({ length: 6 }, (_, i) => moment(1_000 + i * 1_500, true));
    const others = Array.from({ length: 24 }, (_, i) => moment(20_000 + i * 3_000, false));

    const kept = limitMoments([...marks, ...others], 100_000);

    expect(kept).toHaveLength(20);
    expect(kept.filter((m) => m.motivos.includes("marca"))).toEqual(marks);
  });
});

describe("moments while text is being selected", () => {
  const samples = Array.from({ length: 250 }, (_, i) => ({
    tMs: i * 40,
    x: i < 75 ? 100 : Math.min(700, 100 + (i - 75) * 6),
    y: 300,
  }));
  const recorded = (
    clicks: JocaScreenTimeline["clicks"],
    durationMs = 10_000,
  ): JocaScreenTimeline => ({ width: 800, height: 600, durationMs, samples, clicks });
  const drag = { tMs: 3000, x: 100, y: 300, button: "left" as const, upMs: 7000 };
  const chosen = (timeline: JocaScreenTimeline, words: Array<JocaScreenTranscriptWord> = []) =>
    selectLocalMoments(words, timeline, detectDwells(timeline), []).map((m) => m.timestampMs);
  const said = (t0Ms: number) => ({ palavra: "isto", t0Ms, t1Ms: t0Ms + 200 });

  it("takes the picture after a long drag is let go, however it was chosen", () => {
    expect(chosen(recorded([drag]))).toEqual([7150]);
    expect(chosen(recorded([drag]), [said(2500)])).toEqual([7150]);
  });

  it("says one moment for everything pointed at during the same drag", () => {
    expect(chosen(recorded([drag]), [said(3200), said(6800)])).toEqual([7150]);
  });

  it("stays inside the recording when the drag reaches its end", () => {
    expect(chosen(recorded([{ ...drag, upMs: 10_000 }]))).toEqual([10_000]);
    expect(chosen(recorded([{ ...drag, upMs: 60_000 }]))).toEqual([10_000]);
  });

  it("keeps a plain click, an older recording and a release before the press as they were", () => {
    const plain = { tMs: 3000, x: 100, y: 300, button: "left" as const };
    expect(chosen(recorded([plain]))).toEqual([3120]);
    expect(chosen(recorded([{ ...plain, upMs: 1000 }]))).toEqual([3120]);
    // A click right before the drag keeps its own picture.
    const before = { ...plain, tMs: 1000 };
    expect(chosen(recorded([before, { ...drag, tMs: 1500 }]), [])).toContain(1120);
  });

  it("reads a recording from before the release was noted, and moves it when the start is cut", () => {
    const decode = Schema.decodeUnknownSync(JocaScreenTimeline);
    const old = { tMs: 3000, x: 1, y: 2 };
    expect(decode(recorded([old])).clicks).toEqual([old]);
    expect(decode(recorded([drag])).clicks).toEqual([drag]);
    expect(trimScreenTimeline(recorded([drag]), 2000, 6000).clicks).toEqual([
      { ...drag, tMs: 1000, upMs: 4000 },
    ]);
  });
});

describe("where in the video a picture is cut from", () => {
  const changes = (...times: Array<number>) =>
    times.map((tMs) => ({ tMs, ratio: 0.3, bbox: { x: 0, y: 0, width: 10, height: 10 } }));
  const recorded = (titles: ReadonlyArray<readonly [number, string]> = []) => ({
    width: 800,
    height: 600,
    durationMs: 20_000,
    samples: titles.map(([tMs, windowTitle]) => ({ tMs, x: 1, y: 1, element: { windowTitle } })),
    clicks: [],
  });
  const editor = recorded([[0, "Editor"]]);
  const never = Number.POSITIVE_INFINITY;

  it("waits a second after a scroll, and no time on a screen already still", () => {
    expect(sharpFrameMs(4100, changes(2000, 2500, 3000), editor, never)).toBe(4100);
    expect(sharpFrameMs(3100, changes(2000, 2500, 3000), editor, never)).toBe(4000);
    // Still scrolling at the moment: the picture comes from after it stops.
    expect(sharpFrameMs(2600, changes(2000, 2500, 3000, 3500), editor, never)).toBe(4500);
  });

  it("keeps the moment when the scroll goes on and on", () => {
    const endless = changes(...Array.from({ length: 30 }, (_, i) => 1000 + i * 500));
    expect(sharpFrameMs(3000, endless, editor, never)).toBe(3000);
  });

  it("stops short of the next change, of the next moment or the end, and of another window", () => {
    const scrolled = changes(2000, 2500, 3000);
    expect(sharpFrameMs(3100, changes(2000, 2500, 3000, 4000), editor, never)).toBe(3700);
    expect(sharpFrameMs(3100, scrolled, editor, 3600)).toBe(3600);
    expect(sharpFrameMs(3100, scrolled, editor, 2900)).toBe(3100);
    const switched = recorded([
      [0, "Editor"],
      [3800, "Banco"],
    ]);
    expect(sharpFrameMs(3100, scrolled, switched, never)).toBe(3300);
    const pressed = { ...editor, clicks: [{ tMs: 3400, x: 1, y: 1 }] };
    expect(sharpFrameMs(3100, scrolled, pressed, never)).toBe(3400);
  });

  it("does not follow a movement it cannot tell from a change of window", () => {
    expect(sharpFrameMs(2600, changes(2000, 2500, 3000, 3500), recorded(), never)).toBe(2700);
    expect(sharpFrameMs(3100, changes(2000, 2500, 3000), recorded(), never)).toBe(4000);
  });
});
