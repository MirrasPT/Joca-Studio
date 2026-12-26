// oxlint-disable effecttsgo/node-builtin-import -- manages temp test HTML/video files for headless Chromium recording test
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import {
  JocaScreenRecordingMessage,
  type JocaScreenMouseClick,
  type JocaScreenMouseSample,
  type JocaScreenTimeline,
  type JocaScreenTranscriptWord,
} from "@t3tools/contracts";
import { createJocaScreenClock } from "@t3tools/shared/jocaEcraClock";
import * as Schema from "effect/Schema";
import { chromium } from "playwright-core";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { runScreenRecordingPipeline } from "./JocaEcra.ts";
import { isFfmpegAvailable } from "./video.ts";

const decodeUnifiedMessage = Schema.decodeUnknownSync(JocaScreenRecordingMessage);
const tempDirs: Array<string> = [];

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

function findInstalledBrowser(): string | null {
  const candidates = [
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/chromium",
    "/usr/bin/google-chrome",
  ];
  return candidates.find((p) => NodeFS.existsSync(p)) ?? null;
}

const hasFfmpeg = await isFfmpegAvailable();

describe("joca/ecra real test-page recording and proof replay (CPU only)", () => {
  // oxlint-disable-next-line t3code/no-test-timeout-or-unreasoned-skip -- records in real time, then encodes
  it.skipIf(!hasFfmpeg)(
    "records a real headless Chromium test page (exemplo.pt) with masked password field and extracts annotated moments",
    async () => {
      const executablePath = findInstalledBrowser();
      if (!executablePath) return;

      const tmp = makeTempDir("joca-ecra-real-");
      const testHtmlPath = NodePath.join(tmp, "pagina_teste.html");
      NodeFS.writeFileSync(
        testHtmlPath,
        `<!doctype html>
<html lang="pt">
<head>
<meta charset="utf-8" />
<title>Painel de Teste - exemplo.pt</title>
<style>
  body { font-family: system-ui, sans-serif; margin: 0; padding: 32px; background: #0f172a; color: #f8fafc; }
  .card { background: #1e293b; border-radius: 12px; padding: 24px; max-width: 760px; border: 1px solid #334155; }
  .row { display: flex; gap: 16px; align-items: center; margin-top: 16px; }
  button { background: #f97316; color: #fff; border: 0; padding: 10px 18px; border-radius: 8px; font-size: 15px; cursor: pointer; }
  input { padding: 8px 12px; border-radius: 6px; border: 1px solid #475569; background: #0f172a; color: #fff; }
  #toast { display: none; position: fixed; top: 24px; right: 24px; background: #dc2626; color: #fff; padding: 14px 20px; border-radius: 8px; font-weight: 600; }
  #preco { font-size: 12px; color: #cbd5e1; margin-top: 18px; }
</style>
</head>
<body>
  <div class="card">
    <h1 id="titulo">Painel de Encomendas - exemplo.pt</h1>
    <div class="row">
      <button id="btn-exportar">Exportar relatório</button>
      <input id="campo-pass" type="password" value="segredo-de-teste" />
    </div>
    <p id="preco">Subtotal: <strong id="valor-eur">$42,50</strong> (moeda errada)</p>
  </div>
  <div id="toast">Erro 503: Falha na exportação</div>
  <script>
    document.getElementById("btn-exportar").addEventListener("click", () => {
      const t = document.getElementById("toast");
      t.style.display = "block";
    });
  </script>
</body>
</html>`,
        "utf8",
      );

      const browser = await chromium.launch({ headless: true, executablePath });
      let recordedWebm = "";
      const samples: Array<JocaScreenMouseSample> = [];
      const clicks: Array<JocaScreenMouseClick> = [];
      let durationMs = 0;

      try {
        const context = await browser.newContext({
          viewport: { width: 1280, height: 720 },
          recordVideo: { dir: tmp, size: { width: 1280, height: 720 } },
        });
        const page = await context.newPage();
        await page.goto(NodeURL.pathToFileURL(testHtmlPath).href);
        await page.addStyleTag({
          content:
            'input[type="password"] { color: transparent !important; background-color: #18181b !important; border-color: #f97316 !important; }',
        });

        const maskedColor = await page.evaluate<string>(
          `(() => { const el = document.querySelector("#campo-pass"); return el ? getComputedStyle(el).color : ""; })()`,
        );
        expect(maskedColor).toBe("rgba(0, 0, 0, 0)");

        const clock = createJocaScreenClock();
        clock.start(0);

        const moveAndSample = async (x: number, y: number, logicalMs: number, clicked = false) => {
          await page.mouse.move(x, y);
          const tMs = clock.now(logicalMs);
          const el = await page.evaluate<{
            readonly selector: string;
            readonly role: string;
            readonly text: string;
            readonly bounds: {
              readonly x: number;
              readonly y: number;
              readonly width: number;
              readonly height: number;
            };
          } | null>(
            `(() => {
            const node = document.elementFromPoint(${x}, ${y});
            if (!node) return null;
            const r = node.getBoundingClientRect();
            return {
              selector: node.id ? "#" + node.id : node.tagName.toLowerCase(),
              role: node.tagName.toLowerCase(),
              text: (node.textContent || "").trim().slice(0, 80),
              bounds: {
                x: Math.round(r.x),
                y: Math.round(r.y),
                width: Math.round(r.width),
                height: Math.round(r.height),
              },
            };
          })()`,
          );
          samples.push({ tMs, x: Math.round(x), y: Math.round(y), element: el });
          if (clicked) {
            await page.mouse.click(x, y);
            await page.locator("#toast").waitFor({ state: "visible" });
            clicks.push({ tMs, x: Math.round(x), y: Math.round(y), button: "left", element: el });
          }
        };

        const btnBox = (await page.locator("#btn-exportar").boundingBox())!;
        const valBox = (await page.locator("#valor-eur").boundingBox())!;

        await moveAndSample(btnBox.x + btnBox.width / 2, btnBox.y + btnBox.height / 2, 200, true);
        await moveAndSample(btnBox.x + btnBox.width / 2 + 2, btnBox.y + btnBox.height / 2, 500);
        await moveAndSample(btnBox.x + btnBox.width / 2, btnBox.y + btnBox.height / 2 + 1, 800);
        await moveAndSample(valBox.x + valBox.width / 2, valBox.y + valBox.height / 2, 1100);
        await moveAndSample(valBox.x + valBox.width / 2 + 1, valBox.y + valBox.height / 2, 1600);
        durationMs = clock.now(2000);

        const videoHandle = page.video()!;
        await context.close();
        recordedWebm = await videoHandle.path();
      } finally {
        await browser.close();
      }

      const words: ReadonlyArray<JocaScreenTranscriptWord> = [
        { palavra: "Olha", t0Ms: 100, t1Ms: 180 },
        { palavra: "aqui", t0Ms: 220, t1Ms: 420 },
        { palavra: "dá", t0Ms: 450, t1Ms: 600 },
        { palavra: "erro.", t0Ms: 650, t1Ms: 900 },
      ];

      const out = await runScreenRecordingPipeline({
        recordingId: "rec_real_browser",
        videoPath: recordedWebm,
        timeline: {
          width: 1280,
          height: 720,
          durationMs,
          appName: "Joca Browser",
          windowTitle: "Painel de Teste - exemplo.pt",
          samples,
          clicks,
        },
        policy: "local",
        workDir: NodePath.join(tmp, "out"),
        geminiApiKey: null,
        antigravityAvailable: false,
        transcribePcm16: async () => ({
          text: "Olha aqui dá erro.",
          words,
          modelLabel: "test-real-stt",
        }),
      });

      const validated = decodeUnifiedMessage(out.message);
      expect(validated.versao).toBe(1);
      expect(validated.via).toBe("local");
      expect(validated.momentos.length).toBeGreaterThanOrEqual(1);
      for (const m of validated.momentos) {
        expect(NodeFS.existsSync(m.imagens.inteira.path)).toBe(true);
        expect(NodeFS.existsSync(m.imagens.perto!.path)).toBe(true);
        expect(m.imagens.inteira.bytes).toBeGreaterThan(2000);
        expect(m.imagens.perto!.bytes).toBeGreaterThan(1000);
      }
    },
    270_000,
  );

  it.skipIf(!hasFfmpeg)(
    "repeats the external proof fixture with 5/5 hits and 0 false positives when JOCA_PROOF_DIR is set",
    async () => {
      const proofDir = process.env.JOCA_PROOF_DIR;
      if (!proofDir || !NodeFS.existsSync(proofDir)) return;

      const tmp = makeTempDir("joca-ecra-proof-");
      const mouseData = JSON.parse(
        NodeFS.readFileSync(NodePath.join(proofDir, "synthetic/mouse_events.json"), "utf8"),
      ) as JocaScreenTimeline;
      const transcriptData = JSON.parse(
        NodeFS.readFileSync(NodePath.join(proofDir, "local/transcricao_palavras.json"), "utf8"),
      ) as {
        readonly text: string;
        readonly engine: string;
        readonly model: string;
        readonly words: ReadonlyArray<JocaScreenTranscriptWord>;
      };
      const gt = JSON.parse(
        NodeFS.readFileSync(NodePath.join(proofDir, "synthetic/ground_truth.json"), "utf8"),
      ) as {
        readonly expectedMoments: ReadonlyArray<{
          readonly id: string;
          readonly validWindowMs: readonly [number, number];
          readonly targetSelector: string;
          readonly targetPoint: { readonly x: number; readonly y: number };
        }>;
      };

      const out = await runScreenRecordingPipeline({
        recordingId: "proof_repeat_ts",
        videoPath: NodePath.join(proofDir, "synthetic/gravacao.mp4"),
        timeline: mouseData,
        policy: "local",
        workDir: tmp,
        geminiApiKey: "must-be-ignored",
        antigravityAvailable: true,
        transcribePcm16: async () => ({
          text: transcriptData.text,
          words: transcriptData.words,
          modelLabel: `${transcriptData.engine} / ${transcriptData.model}`,
        }),
      });

      const validated = decodeUnifiedMessage(out.message);
      const matchedIds = new Set<string>();
      let hits = 0;
      for (const exp of gt.expectedMoments) {
        const [w0, w1] = exp.validWindowMs;
        const hit = validated.momentos.find((p) => {
          if (matchedIds.has(p.id)) return false;
          const inTime = p.timestampMs >= w0 && p.timestampMs <= w1;
          const dist = Math.hypot(p.cursor!.x - exp.targetPoint.x, p.cursor!.y - exp.targetPoint.y);
          const sameSel = p.elemento?.seletor === exp.targetSelector;
          return inTime && (sameSel || dist <= 90);
        });
        if (hit) {
          matchedIds.add(hit.id);
          hits += 1;
        }
      }
      const falsePositives = validated.momentos.filter((m) => !matchedIds.has(m.id)).length;
      expect(hits).toBe(5);
      expect(falsePositives).toBe(0);
      expect(validated.momentos).toHaveLength(5);
      for (const m of validated.momentos) {
        expect(NodeFS.existsSync(m.imagens.inteira.path)).toBe(true);
        expect(NodeFS.existsSync(m.imagens.perto!.path)).toBe(true);
      }
    },
  );
});
