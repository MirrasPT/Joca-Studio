/**
 * Optional video-model moment pickers (Gemini API and official Antigravity CLI).
 * Never reads or copies Antigravity session/OAuth tokens.
 */
// oxlint-disable effecttsgo/node-builtin-import -- spawns official `agy` CLI and reads video bytes for Gemini upload
// oxlint-disable effecttsgo/global-timers -- subprocess timeout and File API polling run at the async boundary
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import type {
  JocaScreenMomentReason,
  JocaScreenPreparationPolicy,
  JocaScreenTimeline,
  JocaScreenTranscriptWord,
  JocaScreenVia,
  JocaSpendUnits,
} from "@t3tools/contracts";
import { formatScreenTimestamp } from "@t3tools/shared/jocaEcraClock";
import { campo, contagem, unidades } from "../assistente/rotinas/decisao/pedido.ts";
import type { SelectedScreenMoment } from "./sinais.ts";

const GEMINI_API_BASE = "https://generativelanguage.googleapis.com";
const DEFAULT_GEMINI_VIDEO_MODEL = "gemini-3.5-flash-lite";
const DEFAULT_ANTIGRAVITY_VIDEO_MODEL = "gemini-4-hydrogen";

const RESPONSE_JSON_SCHEMA = {
  type: "object",
  required: ["texto_corrigido", "momentos"],
  properties: {
    texto_corrigido: {
      type: "string",
      description: "The whole transcript, in the language it is in, with misheard words corrected.",
    },
    momentos: {
      type: "array",
      items: {
        type: "object",
        required: ["timestamp_ms", "motivo", "descricao"],
        properties: {
          timestamp_ms: { type: "integer" },
          palavra_deitica: { type: ["string", "null"] },
          motivo: {
            type: "string",
            enum: ["deitico", "clique", "paragem", "mudanca_ecra", "erro_transitorio"],
          },
          descricao: { type: "string" },
          frase_associada: { type: "string" },
        },
      },
    },
  },
} as const;

const INSTRUCTIONS = [
  "You prepare screen recordings for an agent that cannot watch video. You also get what the person said, with the time of each word in milliseconds, and their clicks.",
  "1. Correct small transcription mistakes using the text visible on the screen. Never translate.",
  "2. Pick the exact moments (`timestamp_ms`) the agent needs to see as pictures: where the person points at something ('here', 'this') or something short-lived such as an error shows up. At most 20.",
  "3. Skip introductions, transitions and endings with nothing specific on screen. Do not repeat a moment.",
  "4. Write `descricao` in the language the person speaks in the transcript.",
].join("\n");

const describeContext = (
  timeline: JocaScreenTimeline,
  words: ReadonlyArray<JocaScreenTranscriptWord>,
): string =>
  [
    `Program and window: ${timeline.appName ?? ""} · ${timeline.windowTitle ?? ""}`,
    `Clicks: ${JSON.stringify(buildCompactClicks(timeline))}`,
    `Transcript: ${buildCompactWords(words)}`,
  ].join("\n");

export interface VideoModelAnalysisResult {
  readonly via: Exclude<JocaScreenVia, "local">;
  readonly modelo: string;
  readonly textoCorrigido: string | null;
  readonly moments: ReadonlyArray<SelectedScreenMoment>;
}

// Low resolution costs 70 tokens a frame, and one frame a second is sent
// (https://ai.google.dev/gemini-api/docs/interactions/media-resolution, 2026-12-23).
const GEMINI_TOKENS_PER_SECOND = 70;

/** What the Gemini request is expected to use, to hold under the cap before anything is sent. */
export function estimateGeminiVideo(input: {
  readonly durationMs: number;
  readonly words: ReadonlyArray<JocaScreenTranscriptWord>;
  readonly timeline: JocaScreenTimeline;
}) {
  const prompt = INSTRUCTIONS.length + describeContext(input.timeline, input.words).length;
  return {
    model: DEFAULT_GEMINI_VIDEO_MODEL,
    inputTokens:
      Math.ceil(input.durationMs / 1000) * GEMINI_TOKENS_PER_SECOND + Math.ceil(prompt / 4),
    // The corrected transcript comes back whole, with at most twenty moments.
    outputTokens: Math.ceil(buildCompactWords(input.words).length / 4) + 2000,
  };
}

/** Told when a model is asked, and what its answer says it used. */
export interface VideoModelUse {
  readonly sent: (model: string) => void;
  readonly used: (units: JocaSpendUnits) => void;
}

export interface VideoModelDeps {
  readonly fetchImpl?: typeof fetch;
  readonly runAntigravityCli?: (
    args: ReadonlyArray<string>,
    timeoutMs: number,
    signal?: AbortSignal,
  ) => Promise<{ readonly stdout: string; readonly stderr: string; readonly code: number }>;
  readonly sleep?: (ms: number) => Promise<void>;
}

function defaultRunAntigravityCli(
  args: ReadonlyArray<string>,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<{ readonly stdout: string; readonly stderr: string; readonly code: number }> {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const child = NodeChildProcess.spawn("agy", [...args], {
      ...(signal ? { signal, killSignal: "SIGKILL" } : {}),
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    const out: Array<Buffer> = [];
    const err: Array<Buffer> = [];
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill("SIGKILL");
      reject(new Error(`agy timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    child.stdout.on("data", (chunk: Buffer) => out.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => err.push(chunk));
    child.on("error", (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        stdout: Buffer.concat(out).toString("utf8"),
        stderr: Buffer.concat(err).toString("utf8"),
        code: code ?? 1,
      });
    });
  });
}

export async function isAntigravityCliAvailable(deps?: VideoModelDeps): Promise<boolean> {
  try {
    const run = deps?.runAntigravityCli ?? defaultRunAntigravityCli;
    const res = await run(["--version"], 5000);
    return res.code === 0;
  } catch {
    return false;
  }
}

function buildCompactClicks(timeline: JocaScreenTimeline) {
  // A marked moment is not a click, and gets its picture whatever the model picks.
  return timeline.clicks
    .filter((c) => !c.mark)
    .map((c) => ({
      tMs: c.tMs,
      t: formatScreenTimestamp(c.tMs),
      x: c.x,
      y: c.y,
      el: c.element?.selector ?? null,
      texto: c.element?.text ?? null,
    }));
}

function buildCompactWords(words: ReadonlyArray<JocaScreenTranscriptWord>): string {
  return words.map((w) => `[${w.t0Ms}ms]${w.palavra}`).join(" ");
}

function mapModelMotivo(raw: string | undefined): ReadonlyArray<JocaScreenMomentReason> {
  switch (raw) {
    case "deitico":
    case "clique":
    case "paragem":
    case "mudanca_ecra":
      return ["modelo_video", raw];
    case "erro_transitorio":
      return ["modelo_video", "mudanca_ecra"];
    default:
      return ["modelo_video"];
  }
}

interface ParsedModelPayload {
  readonly texto_corrigido?: string;
  readonly momentos?: ReadonlyArray<{
    readonly timestamp_ms?: number;
    readonly palavra_deitica?: string | null;
    readonly motivo?: string;
    readonly descricao?: string;
    readonly frase_associada?: string;
  }>;
}

export function parseVideoModelJson(rawText: string): {
  readonly textoCorrigido: string | null;
  readonly moments: ReadonlyArray<SelectedScreenMoment>;
} {
  const cleaned = rawText.trim();
  let candidate = cleaned;
  const fenced = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) candidate = fenced[1].trim();
  const braceStart = candidate.indexOf("{");
  const braceEnd = candidate.lastIndexOf("}");
  if (braceStart >= 0 && braceEnd > braceStart) {
    candidate = candidate.slice(braceStart, braceEnd + 1);
  }
  const parsed = JSON.parse(candidate) as ParsedModelPayload;
  if (!Array.isArray(parsed.momentos)) {
    throw new Error("Video model response did not contain a valid `momentos` array.");
  }
  const moments: Array<SelectedScreenMoment> = [];
  for (const item of parsed.momentos) {
    if (typeof item.timestamp_ms !== "number" || !Number.isFinite(item.timestamp_ms)) continue;
    moments.push({
      timestampMs: Math.max(0, Math.round(item.timestamp_ms)),
      score: 3,
      motivos: mapModelMotivo(item.motivo),
      palavraDeitica: typeof item.palavra_deitica === "string" ? item.palavra_deitica : null,
      frase: typeof item.frase_associada === "string" ? item.frase_associada : "",
      descricao:
        typeof item.descricao === "string" && item.descricao.trim().length > 0
          ? item.descricao.trim()
          : formatScreenTimestamp(item.timestamp_ms),
    });
  }
  return {
    textoCorrigido:
      typeof parsed.texto_corrigido === "string" && parsed.texto_corrigido.trim().length > 0
        ? parsed.texto_corrigido.trim()
        : null,
    moments,
  };
}

async function analyzeWithGeminiApi(input: {
  readonly apiKey: string;
  readonly videoPath: string;
  readonly mimeType: string;
  readonly words: ReadonlyArray<JocaScreenTranscriptWord>;
  readonly timeline: JocaScreenTimeline;
  readonly model?: string;
  readonly signal?: AbortSignal | undefined;
  readonly deps?: VideoModelDeps;
  readonly use?: VideoModelUse | undefined;
}): Promise<VideoModelAnalysisResult> {
  const within = (ms: number) =>
    AbortSignal.any([AbortSignal.timeout(ms), ...(input.signal ? [input.signal] : [])]);
  input.signal?.throwIfAborted();
  const fetchFn = input.deps?.fetchImpl ?? fetch;
  const sleepFn =
    input.deps?.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const model = input.model ?? DEFAULT_GEMINI_VIDEO_MODEL;
  const videoBytes = NodeFS.readFileSync(input.videoPath);

  // 1. Start resumable upload to Gemini File API
  const startRes = await fetchFn(`${GEMINI_API_BASE}/upload/v1beta/files`, {
    method: "POST",
    headers: {
      "x-goog-api-key": input.apiKey,
      "X-Goog-Upload-Protocol": "resumable",
      "X-Goog-Upload-Command": "start",
      "X-Goog-Upload-Header-Content-Length": String(videoBytes.byteLength),
      "X-Goog-Upload-Header-Content-Type": input.mimeType,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ file: { display_name: NodePath.basename(input.videoPath) } }),
    signal: within(30_000),
  });
  if (!startRes.ok) {
    throw new Error(`Gemini File API start failed with HTTP ${startRes.status}`);
  }
  const uploadUrl = startRes.headers.get("x-goog-upload-url");
  if (!uploadUrl) {
    throw new Error("Gemini File API did not return an upload URL.");
  }

  // 2. Upload bytes
  const uploadRes = await fetchFn(uploadUrl, {
    method: "POST",
    headers: {
      "Content-Length": String(videoBytes.byteLength),
      "X-Goog-Upload-Offset": "0",
      "X-Goog-Upload-Command": "upload, finalize",
    },
    body: videoBytes,
    signal: within(180_000),
  });
  if (!uploadRes.ok) {
    throw new Error(`Gemini File API upload failed with HTTP ${uploadRes.status}`);
  }
  const uploaded = (await uploadRes.json()) as {
    file?: { name?: string; uri?: string; state?: string };
  };
  const fileName = uploaded.file?.name;
  const fileUri = uploaded.file?.uri;
  if (!fileName || !fileUri) {
    throw new Error("Gemini File API response missed file name or URI.");
  }

  try {
    // 3. Poll until ACTIVE (max 60 s)
    let state = uploaded.file?.state ?? "PROCESSING";
    for (let attempt = 0; attempt < 30 && state !== "ACTIVE"; attempt += 1) {
      if (state === "FAILED") throw new Error("Gemini File API rejected the video.");
      await sleepFn(2000);
      input.signal?.throwIfAborted();
      const pollRes = await fetchFn(`${GEMINI_API_BASE}/v1beta/${fileName}`, {
        headers: { "x-goog-api-key": input.apiKey },
        signal: within(20_000),
      });
      if (!pollRes.ok) throw new Error(`Gemini File API status failed with HTTP ${pollRes.status}`);
      const pollJson = (await pollRes.json()) as { state?: string };
      state = pollJson.state ?? "PROCESSING";
    }
    if (state !== "ACTIVE") throw new Error("Timed out waiting for Gemini File API processing.");

    // 4. Call Interactions API with frames-only (`content_layers: ["frames"]`)
    const promptText = [
      "You will receive a silent screen recording (1 FPS).",
      INSTRUCTIONS,
      "Return strictly JSON that follows the schema.",
      describeContext(input.timeline, input.words),
    ].join("\n");

    input.use?.sent(model);
    const analyzeRes = await fetchFn(`${GEMINI_API_BASE}/v1beta/interactions`, {
      method: "POST",
      headers: {
        "x-goog-api-key": input.apiKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model,
        input: [
          {
            type: "video",
            uri: fileUri,
            mime_type: input.mimeType,
            resolution: "low",
            processing: { type: "static", fps: 1.0, content_layers: ["frames"] },
          },
          { type: "text", text: promptText },
        ],
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: RESPONSE_JSON_SCHEMA,
        },
      }),
      signal: within(180_000),
    });
    if (!analyzeRes.ok) {
      throw new Error(`Gemini Interactions API failed with HTTP ${analyzeRes.status}`);
    }
    const rawResp = (await analyzeRes.json()) as {
      output_text?: string;
      steps?: ReadonlyArray<{ content?: ReadonlyArray<{ type?: string; text?: string }> }>;
    };
    const usage = campo(rawResp, "usage");
    const output = contagem(usage, "total_output_tokens");
    input.use?.used(
      unidades({
        entrada: contagem(usage, "total_input_tokens"),
        cache: contagem(usage, "total_cached_tokens"),
        // Thinking comes apart from the answer and costs the same as it.
        saida:
          output === undefined
            ? undefined
            : output + (contagem(usage, "total_thought_tokens") ?? 0),
      }),
    );
    let textOut = rawResp.output_text ?? "";
    if (!textOut && Array.isArray(rawResp.steps)) {
      for (const step of rawResp.steps) {
        for (const part of step.content ?? []) {
          if (part.type === "text" && part.text) textOut = part.text;
        }
      }
    }
    const parsed = parseVideoModelJson(textOut);
    return {
      via: "gemini",
      modelo: model,
      textoCorrigido: parsed.textoCorrigido,
      moments: parsed.moments,
    };
  } finally {
    // Always delete the temporary file from Google servers.
    await fetchFn(`${GEMINI_API_BASE}/v1beta/${fileName}`, {
      method: "DELETE",
      headers: { "x-goog-api-key": input.apiKey },
      signal: AbortSignal.timeout(15_000),
    }).catch(() => undefined);
  }
}

/**
 * Uses ONLY the official unmodified `agy` CLI in headless mode (permitted by Google Antigravity
 * Terms of Service). Never reads, touches or copies Antigravity session tokens.
 */
async function analyzeWithAntigravityOfficialCli(input: {
  readonly videoPath: string;
  readonly words: ReadonlyArray<JocaScreenTranscriptWord>;
  readonly timeline: JocaScreenTimeline;
  readonly signal?: AbortSignal | undefined;
  readonly deps?: VideoModelDeps;
  readonly use?: VideoModelUse | undefined;
}): Promise<VideoModelAnalysisResult> {
  const run = input.deps?.runAntigravityCli ?? defaultRunAntigravityCli;
  // Command lines are limited to 32 K characters on Windows, and ten minutes of speech pass that.
  const contextPath = NodePath.join(NodePath.dirname(input.videoPath), "context.txt");
  NodeFS.writeFileSync(contextPath, describeContext(input.timeline, input.words));
  const prompt = [
    `Read the silent screen recording "${input.videoPath}" with your native read_file tool (VideoOptions: ContentLayers=["frames"], FPS=1, MediaResolution="low").`,
    `Then read the text file "${contextPath}": it has the clicks and the transcript.`,
    INSTRUCTIONS,
    "Return ONLY one valid JSON object:",
    '{ "texto_corrigido": string, "momentos": [{ "timestamp_ms": number, "palavra_deitica": string|null, "motivo": "deitico"|"clique"|"paragem"|"mudanca_ecra", "descricao": string, "frase_associada": string }] }',
  ].join("\n");

  input.use?.sent(DEFAULT_ANTIGRAVITY_VIDEO_MODEL);
  const res = await run(
    [
      "-p",
      prompt,
      "--model",
      DEFAULT_ANTIGRAVITY_VIDEO_MODEL,
      "--effort",
      "low",
      "--output-format",
      "json",
    ],
    120_000,
    input.signal,
  );
  if (res.code !== 0) {
    throw new Error(`Official agy CLI exited with ${res.code}: ${res.stderr.trim().slice(0, 300)}`);
  }

  let rawText = res.stdout.trim();
  try {
    const envelope = JSON.parse(rawText) as {
      result?: string;
      response?: string;
      text?: string;
      output?: string;
    };
    const inner = envelope.result ?? envelope.response ?? envelope.text ?? envelope.output;
    if (typeof inner === "string" && inner.trim().length > 0) rawText = inner;
  } catch {
    // Raw stdout may already contain the model's text directly.
  }

  const parsed = parseVideoModelJson(rawText);
  return {
    via: "antigravity",
    modelo: DEFAULT_ANTIGRAVITY_VIDEO_MODEL,
    textoCorrigido: parsed.textoCorrigido,
    moments: parsed.moments,
  };
}

/**
 * Runs the video model the person picked, and only that one: `gemini-if-connected` needs the key
 * connected in the app, `antigravity` needs its CLI, and `local` makes no outbound connection and
 * starts no program. Give it a video without sound: the voice stays on this computer.
 */
export async function maybeAnalyzeWithVideoModel(input: {
  readonly policy: JocaScreenPreparationPolicy;
  readonly geminiApiKey: string | null;
  readonly antigravityAvailable: boolean;
  readonly videoPath: string;
  readonly mimeType: string;
  readonly words: ReadonlyArray<JocaScreenTranscriptWord>;
  readonly timeline: JocaScreenTimeline;
  readonly signal?: AbortSignal | undefined;
  readonly deps?: VideoModelDeps;
  readonly use?: VideoModelUse | undefined;
}): Promise<{
  readonly result: VideoModelAnalysisResult | null;
  readonly fallbackReason: string | null;
}> {
  const analyze =
    input.policy === "gemini-if-connected" && input.geminiApiKey
      ? analyzeWithGeminiApi({ ...input, apiKey: input.geminiApiKey })
      : input.policy === "antigravity" && input.antigravityAvailable
        ? analyzeWithAntigravityOfficialCli(input)
        : null;
  if (analyze === null) return { result: null, fallbackReason: null };
  try {
    return { result: await analyze, fallbackReason: null };
  } catch (error) {
    input.signal?.throwIfAborted();
    const message = error instanceof Error ? error.message : String(error);
    const model = input.policy === "antigravity" ? "Antigravity" : "Gemini";
    return { result: null, fallbackReason: `${model} failed (${message}).` };
  }
}
