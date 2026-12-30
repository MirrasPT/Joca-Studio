/**
 * Server service for screen recording preparation, storage, recovery and chat delivery.
 * Orchestrates local word-timestamped STT, the video model the person picked (none under
 * `policy: "local"`), local high-quality frame
 * extraction with cursor markers, and attachment-backed delivery to any chat provider.
 */
// oxlint-disable effecttsgo/node-builtin-import -- manages local recording directories, temp trim files and attachment copies
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import {
  getProviderAttachmentLimitError,
  type ChatAttachment,
  ChatAttachmentId,
  CommandId,
  DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS,
  type JocaScreenCancelInput,
  type JocaScreenDeleteInput,
  JocaScreenError,
  type JocaScreenGetInput,
  type JocaScreenListInput,
  type JocaScreenListResult,
  type JocaScreenPreparationPolicy,
  type JocaScreenPrepareInput,
  type JocaScreenPrepareResult,
  type JocaScreenRecord,
  type JocaScreenStatusResult,
  JocaScreenTimeline,
  type JocaScreenTranscribeInput,
  type JocaScreenTranscript,
  type JocaScreenTranscriptWord,
  type JocaScreenVia,
  type JocaScreenVideoTool,
  type JocaScreenVideoToolInput,
  type JocaSpendUnits,
  MessageId,
  type SpeechTranscriptionOptions,
  type ThreadId,
} from "@t3tools/contracts";
import { alignCorrectedText, screenCutEnd, screenWordsInCut } from "@t3tools/shared/jocaEcraClock";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";
import * as HostProcess from "@t3tools/shared/HostProcess";

import {
  createAttachmentId,
  parseThreadSegmentFromAttachmentId,
  PENDING_ATTACHMENT_THREAD_SEGMENT,
  resolveAttachmentPathById,
  toSafeThreadAttachmentSegment,
} from "../../attachmentStore.ts";
import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import * as ServerConfig from "../../config.ts";
import * as ThreadLaunch from "../../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import * as ServerSettings from "../../serverSettings.ts";
import * as SpeechModelStore from "../../speech/SpeechModelStore.ts";
import * as SpeechService from "../../speech/SpeechService.ts";
import { nomeDoSegredo } from "../conexoes/JocaConexoes.ts";
import { estadoDoFio, guardarParaORetomar } from "../copias/espera.ts";
import { enviarMensagem } from "../copias/guardados.ts";
import * as JocaGasto from "../gasto/JocaGasto.ts";
import { registarGastoDoEcra, reservarOrcamentoDoEcra } from "../gasto/registarEcra.ts";
import { removeSoon } from "./apagar.ts";
import { ffmpegBuildFor, findFfmpeg, useDownloadedFfmpeg } from "./ffmpeg.ts";
import {
  estimateGeminiVideo,
  isAntigravityCliAvailable,
  maybeAnalyzeWithVideoModel,
  type VideoModelDeps,
  type VideoModelUse,
} from "./modelos.ts";
import { buildUnifiedScreenMessage } from "./montar.ts";
import {
  carryKnownElements,
  detectDwells,
  limitMoments,
  addMarkedMoments,
  selectLocalMoments,
  supplementMissedFastChanges,
  trimScreenTimeline,
  type ScreenVisualChange,
  type SelectedScreenMoment,
} from "./sinais.ts";
import { makeScreenStore, type UpsertScreenRecording } from "./store.ts";
import { screenTexts } from "./textos.ts";
import {
  copyVideoWithoutSound,
  detectVisualChanges,
  ensureVideoUnderMaxBytes,
  extractAudioPcm16,
  isFfmpegAvailable,
  probeVideo,
  trimVideoFile,
} from "./video.ts";

export class JocaEcra extends Context.Service<
  JocaEcra,
  {
    readonly prepare: (
      input: JocaScreenPrepareInput,
    ) => Effect.Effect<JocaScreenPrepareResult, JocaScreenError>;
    readonly get: (
      input: JocaScreenGetInput,
    ) => Effect.Effect<JocaScreenRecord | null, JocaScreenError>;
    readonly list: (
      input: JocaScreenListInput,
    ) => Effect.Effect<JocaScreenListResult, JocaScreenError>;
    readonly deleteRecording: (
      input: JocaScreenDeleteInput,
    ) => Effect.Effect<{ readonly deleted: boolean }, JocaScreenError>;
    readonly status: Effect.Effect<JocaScreenStatusResult, JocaScreenError>;
    readonly transcribe: (
      input: JocaScreenTranscribeInput,
    ) => Effect.Effect<JocaScreenTranscript, JocaScreenError>;
    /** Stops preparing a recording, along with any request it has running. */
    readonly cancel: (
      input: JocaScreenCancelInput,
    ) => Effect.Effect<{ readonly cancelled: boolean }>;
    readonly videoTool: (
      input: JocaScreenVideoToolInput,
    ) => Effect.Effect<JocaScreenVideoTool, JocaScreenError>;
  }
>()("t3/joca/ecra/JocaEcra") {}

const decodeTimelineJson = Schema.decodeUnknownOption(Schema.fromJsonString(JocaScreenTimeline));

const screenError = (
  reason: JocaScreenError["reason"],
  detail: string,
  cause?: unknown,
): JocaScreenError =>
  new JocaScreenError({ reason, detail, ...(cause === undefined ? {} : { cause }) });

/** The first line of the message, without its markdown: a name until a better one is generated. */
const chatTitleFrom = (text: string): string =>
  text
    .split("\n", 1)[0]!
    .replace(/^#+\s*/, "")
    .slice(0, 120)
    .trim() || "Screen recording";

function resolveScreenSpeechOptions(input: {
  readonly speechOptions?: SpeechTranscriptionOptions | undefined;
  readonly language?: string | undefined;
}): SpeechTranscriptionOptions {
  if (input.speechOptions) {
    return {
      ...DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS,
      ...input.speechOptions,
    };
  }
  const lang = input.language?.trim();
  return {
    ...DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS,
    ...(lang ? { speechLanguage: lang as SpeechTranscriptionOptions["speechLanguage"] } : {}),
  };
}

function inferVideoMimeType(filePath: string): string {
  const ext = NodePath.extname(filePath).toLowerCase();
  if (ext === ".webm") return "video/webm";
  if (ext === ".mov") return "video/quicktime";
  return "video/mp4";
}

function safeIdSegment(id: string): string {
  return id.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 96) || "rec";
}

const isJocaScreenError = Schema.is(JocaScreenError);

interface HeardSpeech {
  readonly text: string;
  readonly words: ReadonlyArray<JocaScreenTranscriptWord>;
}

const PCM_BYTES_PER_MS = 32; // 16 kHz mono 16-bit

/** The monthly cap and the ledger around the video model. */
export interface ScreenModelSpend extends VideoModelUse {
  /** Asked before Gemini gets anything; false keeps the preparation on this computer. */
  readonly hold: (estimate: ReturnType<typeof estimateGeminiVideo>) => Promise<boolean>;
}

/**
 * Pure reusable pipeline core, callable both from the Effect service and directly from proof/unit
 * tests without needing a live HTTP server.
 */
export async function runScreenRecordingPipeline(input: {
  readonly recordingId: string;
  readonly videoPath: string;
  /** 16 kHz mono 16-bit samples of the uncut recording, so the voice needs no FFmpeg. */
  readonly audioPath?: string | null;
  readonly timeline: JocaScreenTimeline;
  readonly policy: JocaScreenPreparationPolicy;
  readonly trimStartMs?: number;
  readonly trimEndMs?: number | null;
  readonly language?: string;
  readonly textLanguage?: string;
  /** What was heard in the uncut recording, when that is already known. */
  readonly transcript?: HeardSpeech;
  /** The person's own text for what is left after the cut. */
  readonly editedTranscript?: string | null;
  readonly allowWithoutTranscript?: boolean;
  readonly workDir: string;
  readonly geminiApiKey: string | null;
  readonly antigravityAvailable: boolean;
  readonly transcribePcm16: (
    pcm16: Uint8Array,
    language: string,
  ) => Promise<HeardSpeech & { readonly modelLabel: string }>;
  readonly onFrameSaved?: (
    momentId: string,
    variant: "inteira" | "perto",
    filePath: string,
  ) => string | undefined;
  readonly videoAttachmentId?: string;
  readonly signal?: AbortSignal;
  readonly modelDeps?: VideoModelDeps;
  readonly spend?: ScreenModelSpend;
}): Promise<{
  readonly finalVideoPath: string;
  readonly message: JocaScreenPrepareResult["message"];
  readonly fallbackReason: string | null;
}> {
  const { signal } = input;
  signal?.throwIfAborted();
  NodeFS.mkdirSync(input.workDir, { recursive: true });
  const trimStart = Math.max(0, Math.round(input.trimStartMs ?? 0));
  const trimEnd = screenCutEnd(input.trimEndMs, input.timeline.durationMs);
  const needsTrim = trimStart > 0 || trimEnd !== null;
  const canReadVideo = await isFfmpegAvailable();
  // Sending it uncut would show what the person cut.
  if (needsTrim && !canReadVideo) throw screenError("video-tool", "Cutting needs FFmpeg.");

  let sharpVideoPath = input.videoPath;
  let timeline = input.timeline;
  if (needsTrim) {
    sharpVideoPath = NodePath.join(input.workDir, "trimmed.mp4");
    await trimVideoFile(input.videoPath, sharpVideoPath, trimStart, trimEnd, {
      durationMs: timeline.durationMs,
      ...(signal ? { signal } : {}),
    });
    timeline = trimScreenTimeline(timeline, trimStart, trimEnd);
  }
  timeline = carryKnownElements(timeline);

  const probe = canReadVideo ? await probeVideo(sharpVideoPath, signal) : null;
  const width = probe?.width ?? timeline.width;
  const height = probe?.height ?? timeline.height;
  const durationMs = probe?.durationMs || timeline.durationMs;
  const language = input.language ?? "auto";
  const texts = screenTexts(input.textLanguage ?? input.language);
  const notes: Array<string> = canReadVideo ? [] : [texts.noVideoTool];

  // 1. The voice becomes text on this computer, with word-level timestamps.
  let sttModelLabel = "transcribe-cpp";
  const listen = async (): Promise<HeardSpeech> => {
    const known = input.transcript;
    // Without the time of each word there is no telling which part of the text was cut.
    if (known && (!needsTrim || known.text === "" || known.words.length > 0)) {
      if (!needsTrim) return known;
      const words = screenWordsInCut(known.words, { startMs: trimStart, endMs: trimEnd }).map(
        (w) => ({ ...w, t0Ms: w.t0Ms - trimStart, t1Ms: w.t1Ms - trimStart }),
      );
      return { text: words.map((w) => w.palavra).join(" "), words };
    }
    let pcm16: Uint8Array;
    if (input.audioPath && NodeFS.existsSync(input.audioPath)) {
      pcm16 = new Uint8Array(NodeFS.readFileSync(input.audioPath)).slice(
        trimStart * PCM_BYTES_PER_MS,
        trimEnd === null ? undefined : trimEnd * PCM_BYTES_PER_MS,
      );
    } else if (probe === null) {
      throw new Error("The voice cannot be read from the video without FFmpeg.");
    } else if (probe.hasAudio) {
      pcm16 = await extractAudioPcm16(sharpVideoPath, signal);
    } else {
      return { text: "", words: [] };
    }
    if (pcm16.byteLength === 0) return { text: "", words: [] };
    const stt = await input.transcribePcm16(pcm16, language);
    sttModelLabel = stt.modelLabel;
    const words = durationMs > 0 ? stt.words.filter((w) => w.t0Ms <= durationMs + 250) : stt.words;
    return words.length === stt.words.length
      ? { text: stt.text, words }
      : { text: words.map((w) => w.palavra).join(" "), words };
  };
  const edited = input.editedTranscript?.trim() ?? null;
  let heard: HeardSpeech;
  try {
    heard = await listen();
  } catch (error) {
    signal?.throwIfAborted();
    if (!input.allowWithoutTranscript && !edited)
      throw screenError("transcription", "The voice could not be transcribed.", error);
    heard = { text: "", words: [] };
    if (!edited) notes.push(texts.noTranscript);
  }
  signal?.throwIfAborted();
  let text = edited ?? heard.text;
  let words = edited === null ? heard.words : alignCorrectedText(heard.words, edited);

  // 2. The chat attachment stays under 50 MB; pictures are still cut from the sharp video.
  const finalVideoPath = canReadVideo
    ? await ensureVideoUnderMaxBytes(
        sharpVideoPath,
        NodePath.join(input.workDir, "compressed.mp4"),
        durationMs,
        undefined,
        signal,
      )
    : sharpVideoPath;

  // 3. Local signals always run; the video model only when the person chose one.
  let via: JocaScreenVia = "local";
  let modelo = sttModelLabel;
  let originalText: string | undefined;
  let fallbackReason: string | null = null;
  let moments: ReadonlyArray<SelectedScreenMoment> = [];
  let screenChanges: ReadonlyArray<ScreenVisualChange> = [];
  if (canReadVideo) {
    screenChanges = await detectVisualChanges(
      sharpVideoPath,
      width,
      height,
      2.0,
      Math.max(120_000, durationMs),
      signal,
    );
    const analyze = async () => {
      const usesModel =
        (input.policy === "gemini-if-connected" && input.geminiApiKey !== null) ||
        (input.policy === "antigravity" && input.antigravityAvailable);
      if (!usesModel) return { result: null, fallbackReason: null };
      if (
        input.policy === "gemini-if-connected" &&
        input.spend &&
        !(await input.spend.hold(estimateGeminiVideo({ durationMs, words, timeline })))
      ) {
        notes.push(texts.overBudget);
        return {
          result: null,
          fallbackReason: "The monthly spending cap leaves no room for Gemini.",
        };
      }
      const silentPath = NodePath.join(
        input.workDir,
        `silent${NodePath.extname(finalVideoPath) || ".mp4"}`,
      );
      await copyVideoWithoutSound(finalVideoPath, silentPath, signal);
      try {
        return await maybeAnalyzeWithVideoModel({
          policy: input.policy,
          geminiApiKey: input.geminiApiKey,
          antigravityAvailable: input.antigravityAvailable,
          videoPath: silentPath,
          mimeType: inferVideoMimeType(silentPath),
          words,
          timeline,
          signal,
          ...(input.modelDeps ? { deps: input.modelDeps } : {}),
          use: input.spend,
        });
      } finally {
        NodeFS.rmSync(silentPath, { force: true });
      }
    };
    const outcome = await analyze();
    signal?.throwIfAborted();
    fallbackReason = outcome.fallbackReason;
    if (outcome.result && outcome.result.moments.length > 0) {
      via = outcome.result.via;
      modelo = outcome.result.modelo;
      if (edited === null && outcome.result.textoCorrigido) {
        originalText = text;
        text = outcome.result.textoCorrigido;
        words = alignCorrectedText(words, text);
      }
      moments = supplementMissedFastChanges(outcome.result.moments, screenChanges, timeline, texts);
    } else {
      moments = selectLocalMoments(words, timeline, detectDwells(timeline), screenChanges, texts);
    }
    moments = addMarkedMoments(moments, words, timeline, texts);
  }
  const selectedMoments = limitMoments(moments, durationMs);
  if (selectedMoments.length < moments.length)
    notes.push(texts.leftOut(moments.length - selectedMoments.length));

  // 4. Full-size annotated pictures and closeups, always cut on this computer.
  const message = await buildUnifiedScreenMessage({
    via,
    modelo,
    videoPath: finalVideoPath,
    picturesFrom: sharpVideoPath,
    videoMimeType: inferVideoMimeType(finalVideoPath),
    ...(input.videoAttachmentId ? { videoAttachmentId: input.videoAttachmentId } : {}),
    width,
    height,
    durationMs,
    timeline,
    language,
    transcriptText: text,
    originalText,
    texts,
    notes,
    signal,
    words,
    selectedMoments,
    screenChanges,
    framesDir: NodePath.join(input.workDir, "frames"),
    ...(input.onFrameSaved ? { onFrameSaved: input.onFrameSaved } : {}),
  });

  return { finalVideoPath, message, fallbackReason };
}

const make = Effect.gen(function* () {
  const store = yield* makeScreenStore;
  const sql = yield* Effect.serviceOption(SqlClient.SqlClient);
  const config = yield* ServerConfig.ServerConfig;
  const speech = yield* SpeechService.SpeechService;
  const settings = yield* ServerSettings.ServerSettingsService;
  const secretStore = yield* ServerSecretStore.ServerSecretStore;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const launches = yield* ThreadLaunch.ThreadLaunchService;
  const downloads = yield* SpeechModelStore.SpeechModelStore;
  const gasto = yield* JocaGasto.JocaGasto;
  const videoToolBuild = ffmpegBuildFor(
    yield* HostProcess.Platform,
    yield* HostProcess.Architecture,
  );
  const scope = yield* Scope.Scope;

  const recordingsRoot = NodePath.join(config.stateDir, "joca-ecra");

  const resolveGeminiKey = Effect.gen(function* () {
    const serverSettings = yield* settings.getSettings.pipe(Effect.orElseSucceed(() => null));
    const keys = serverSettings?.jocaApiKeys ?? [];
    for (const entry of keys) {
      if (!entry.enabled) continue;
      if (entry.variable === "GEMINI_API_KEY" || entry.variable === "GOOGLE_API_KEY") {
        const secret = yield* secretStore
          .get(nomeDoSegredo(entry.id))
          .pipe(Effect.orElseSucceed(() => Option.none<Uint8Array>()));
        if (Option.isSome(secret)) {
          const decoded = new TextDecoder().decode(secret.value).trim();
          if (decoded.length > 0) return decoded;
        }
      }
    }
    return null;
  });

  const transcribePcm16 = Effect.fn("JocaEcra.transcribePcm16")(function* (
    pcm16: Uint8Array,
    options: SpeechTranscriptionOptions,
  ) {
    let words: ReadonlyArray<JocaScreenTranscriptWord> = [];
    const text = yield* speech.transcribe(pcm16, options, "pcm16", (rawWords) => {
      words = rawWords.map((w) => ({
        palavra: w.text,
        t0Ms: Math.max(0, Math.round(w.t0Ms)),
        t1Ms: Math.max(0, Math.round(w.t1Ms)),
      }));
    });
    // The person's vocabulary and clean-up only reach the text, so the words follow it.
    return { text, words: alignCorrectedText(words, text) };
  });

  let toolDownload: Fiber.Fiber<unknown> | null = null;
  let toolBytes = 0;
  let toolProblem: JocaScreenVideoTool["problem"] = null;
  let toolLookedFor = false;
  const inspectVideoTool = Effect.gen(function* () {
    if (!toolLookedFor && videoToolBuild) {
      const file = yield* downloads.installedPath(videoToolBuild);
      if (file) useDownloadedFfmpeg(file);
      toolLookedFor = true;
    }
    const found = yield* Effect.promise(() => findFfmpeg());
    return {
      state: found ?? (toolDownload ? "downloading" : videoToolBuild ? "missing" : "unsupported"),
      totalBytes: videoToolBuild?.size ?? 0,
      downloadedBytes: toolBytes,
      problem: toolProblem,
    } satisfies JocaScreenVideoTool;
  });
  // Video thumbnails use the same program, before anyone records.
  yield* inspectVideoTool.pipe(Effect.ignoreCause, Effect.forkIn(scope));

  const downloadVideoTool = (build: NonNullable<typeof videoToolBuild>) =>
    downloads
      .download(build, {
        onProgress: (bytes) => {
          toolBytes = bytes;
        },
      })
      .pipe(
        Effect.tap((file) => Effect.sync(() => useDownloadedFfmpeg(file))),
        Effect.catch((error) =>
          Effect.logWarning("Could not download FFmpeg", { error }).pipe(
            Effect.andThen(
              Effect.sync(() => {
                toolProblem =
                  error._tag === "PlatformError"
                    ? "disk"
                    : error._tag === "SpeechModelDownloadError" && error.reason !== "status"
                      ? "file"
                      : "connection";
              }),
            ),
          ),
        ),
        Effect.ensuring(
          Effect.sync(() => {
            toolDownload = null;
          }),
        ),
      );

  /** Only an upload nobody has sent yet; any other id or path would leak another chat's file. */
  const resolvePendingUpload = (ref: string): string | null =>
    parseThreadSegmentFromAttachmentId(ref) === PENDING_ATTACHMENT_THREAD_SEGMENT
      ? resolveAttachmentPathById({ attachmentsDir: config.attachmentsDir, attachmentId: ref })
      : null;

  const copyIntoAttachments = (
    threadId: ThreadId,
    sourcePath: string,
    extension: string,
  ): { readonly attachmentId: string; readonly sizeBytes: number } | null => {
    const attachmentId = createAttachmentId(threadId, extension);
    if (!attachmentId) return null;
    const extClean = extension.startsWith(".") ? extension : `.${extension}`;
    const destPath = NodePath.join(config.attachmentsDir, `${attachmentId}${extClean}`);
    NodeFS.mkdirSync(config.attachmentsDir, { recursive: true });
    NodeFS.copyFileSync(sourcePath, destPath);
    return { attachmentId, sizeBytes: NodeFS.statSync(destPath).size };
  };

  const resolveTimeline = (input: JocaScreenPrepareInput): JocaScreenTimeline => {
    if (input.timeline) return input.timeline;
    if (input.timelineRef) {
      const fromJson = decodeTimelineJson(input.timelineRef);
      if (Option.isSome(fromJson)) return fromJson.value;
    }
    return {
      width: 1280,
      height: 720,
      durationMs: 0,
      samples: [],
      clicks: [],
    };
  };

  const removeAttachmentByIdSync = (attachmentId: string | null | undefined) => {
    if (!attachmentId) return;
    const p = resolveAttachmentPathById({
      attachmentsDir: config.attachmentsDir,
      attachmentId,
    });
    if (p) removeSoon(p);
  };

  const removePendingUploadIfOwned = (ref: string | null | undefined) => {
    if (!ref) return;
    if (parseThreadSegmentFromAttachmentId(ref) !== PENDING_ATTACHMENT_THREAD_SEGMENT) return;
    removeAttachmentByIdSync(ref);
  };

  const scrubMessagePaths = (
    message: JocaScreenPrepareResult["message"],
    videoAttId: string | null,
  ): JocaScreenPrepareResult["message"] => {
    const videoRefPath = videoAttId ? `attachment:${videoAttId}` : "";
    return {
      ...message,
      gravacao: {
        ...message.gravacao,
        videoPath: videoRefPath,
        ...(videoAttId ? { videoAttachmentId: videoAttId } : {}),
      },
      momentos: message.momentos.map((m) => ({
        ...m,
        imagens: {
          inteira: {
            ...m.imagens.inteira,
            path: m.imagens.inteira.attachmentId
              ? `attachment:${m.imagens.inteira.attachmentId}`
              : "",
          },
          ...(m.imagens.perto
            ? {
                perto: {
                  ...m.imagens.perto,
                  path: m.imagens.perto.attachmentId
                    ? `attachment:${m.imagens.perto.attachmentId}`
                    : "",
                },
              }
            : {}),
        },
      })),
      mensagemChat: {
        ...message.mensagemChat,
        blocos: message.mensagemChat.blocos.map((b) =>
          b.tipo === "imagem"
            ? { ...b, path: b.attachmentId ? `attachment:${b.attachmentId}` : "" }
            : b,
        ),
        videoAnexo: {
          ...message.mensagemChat.videoAnexo,
          path: videoRefPath,
          ...(videoAttId ? { attachmentId: videoAttId } : {}),
        },
      },
    };
  };

  // Work left by a server that stopped halfway: nothing resumes it, so it must not look alive.
  yield* Effect.sync(() => NodeFS.rmSync(recordingsRoot, { recursive: true, force: true })).pipe(
    Effect.ignoreCause,
  );
  yield* store.failInterrupted.pipe(Effect.ignore);

  const runRuntime = Effect.runPromiseWith(yield* Effect.context<never>());

  /** The attempt that owns each recording now. An older one may finish, but no longer writes. */
  const attempts = new Map<string, AbortController>();
  /** Requests still being checked: a cancel can arrive before one owns its recording. */
  const arriving = new Map<{ readonly jobId: string }, AbortController>();
  const writes = Semaphore.makeUnsafe(1);

  return JocaEcra.of({
    status: Effect.gen(function* () {
      const [geminiKey, antigravityAvailable, videoTool] = yield* Effect.all(
        [resolveGeminiKey, Effect.promise(() => isAntigravityCliAvailable()), inspectVideoTool],
        { concurrency: "unbounded" },
      );
      return {
        geminiConnected: geminiKey !== null,
        antigravityAvailable,
        videoTool,
      } satisfies JocaScreenStatusResult;
    }).pipe(
      Effect.mapError((cause) =>
        screenError("unavailable", "Could not inspect screen status.", cause),
      ),
    ),

    videoTool: Effect.fn("JocaEcra.videoTool")(function* (input) {
      if (!videoToolBuild) return yield* inspectVideoTool;
      if (input.action === "download" && toolDownload === null) {
        toolProblem = null;
        toolDownload = yield* downloadVideoTool(videoToolBuild).pipe(Effect.forkIn(scope));
      }
      if (input.action !== "download" && toolDownload) yield* Fiber.interrupt(toolDownload);
      if (input.action === "remove") {
        useDownloadedFfmpeg(null);
        toolBytes = 0;
        yield* downloads
          .remove(videoToolBuild)
          .pipe(
            Effect.mapError((cause) =>
              screenError("video-tool", "Could not remove the video add-on.", cause),
            ),
          );
      }
      return yield* inspectVideoTool;
    }),

    cancel: Effect.fn("JocaEcra.cancel")(function* (input) {
      const found = [...arriving]
        .filter(([request]) => request.jobId === input.jobId)
        .map(([, attempt]) => attempt);
      const owner = attempts.get(input.jobId);
      if (owner) found.push(owner);
      yield* Effect.sync(() => {
        for (const attempt of found) attempt.abort(new Error("The recording was cancelled."));
      });
      return { cancelled: found.length > 0 };
    }),

    transcribe: Effect.fn("JocaEcra.transcribe")(function* (input) {
      const audioPath = resolvePendingUpload(input.audioRef);
      if (!audioPath) return yield* screenError("not-found", "The recorded voice was not found.");
      return yield* Effect.try({
        try: () => new Uint8Array(NodeFS.readFileSync(audioPath)),
        catch: (cause) => screenError("io", "Could not read the recorded voice.", cause),
      }).pipe(
        Effect.flatMap((pcm16) =>
          pcm16.byteLength === 0
            ? Effect.succeed({ text: "", words: [] })
            : transcribePcm16(pcm16, resolveScreenSpeechOptions(input)).pipe(
                Effect.mapError((cause) =>
                  cause._tag === "SpeechModelNotFoundError"
                    ? screenError("unavailable", "No speech model is installed.", cause)
                    : screenError("transcription", "The voice could not be transcribed.", cause),
                ),
              ),
        ),
        Effect.ensuring(Effect.sync(() => removePendingUploadIfOwned(input.audioRef))),
      );
    }),

    prepare: Effect.fn("JocaEcra.prepare")(
      function* (input) {
        // oxlint-disable-next-line effecttsgo/abort-controller-in-effect -- another request, or a newer attempt, aborts this one
        const attempt = new AbortController();
        arriving.set(input, attempt);
        const pedidoEm = yield* Clock.currentTimeMillis;
        const previous = yield* store
          .getById(input.jobId)
          .pipe(
            Effect.mapError((cause) => screenError("storage", "Could not read recording.", cause)),
          );
        // A send that failed must not tie the recording to a chat that never came to exist.
        if (previous !== null && previous.threadId !== (input.threadId ?? null)) {
          const taken =
            previous.status === "sent" ||
            (previous.threadId !== null &&
              (yield* threads
                .getThreadShell(previous.threadId)
                .pipe(
                  Effect.mapError((cause) => screenError("unavailable", "Chat not found.", cause)),
                )) !== null);
          if (taken) {
            return yield* screenError("invalid", "This recording belongs to another chat.");
          }
        }
        // The answer to a delivered send can be lost with the connection; a retry must not repeat it.
        if (previous?.status === "sent" && previous.message !== null) {
          removePendingUploadIfOwned(input.videoRef);
          removePendingUploadIfOwned(input.audioRef);
          return {
            recordingId: previous.recordingId,
            moments: previous.message.momentos,
            transcriptRef: previous.message.transcricao.texto,
            message: previous.message,
            sentMessageId: previous.messageId,
            fallbackReason: previous.fallbackReason ?? null,
          } satisfies JocaScreenPrepareResult;
        }
        const videoPath = resolvePendingUpload(input.videoRef);
        if (!videoPath) {
          return yield* screenError("not-found", "The recorded video file could not be found.");
        }
        const audioPath = input.audioRef ? resolvePendingUpload(input.audioRef) : null;
        const timeline = resolveTimeline(input);
        const trimStart = Math.max(0, Math.round(input.trimStartMs ?? 0));
        const trimEnd = screenCutEnd(input.trimEndMs, timeline.durationMs);
        const trimmedTimeline =
          trimStart > 0 || trimEnd !== null
            ? trimScreenTimeline(timeline, trimStart, trimEnd)
            : timeline;
        // An abandoned attempt can still be writing when the person retries, so each has its own folder.
        const recordingDir = NodePath.join(recordingsRoot, safeIdSegment(input.jobId));
        const attemptId = NodeCrypto.randomUUID();
        const workDir = NodePath.join(recordingDir, attemptId);
        // Each attempt may ask the model again, so each has its own line in the ledger.
        const usageId = `screen:${input.jobId}:${attemptId}`;
        const call: { held: boolean; model: string | null; units: JocaSpendUnits } = {
          held: false,
          model: null,
          units: {},
        };
        const record = (via: "gemini" | "antigravity" | "local", model: string) =>
          registarGastoDoEcra({
            usageId,
            via,
            model,
            ...call.units,
            durationMs: trimmedTimeline.durationMs,
            threadId: input.threadId,
            reservationId: call.held && via === "gemini" ? usageId : undefined,
          }).pipe(Effect.provideService(JocaGasto.JocaGasto, gasto));
        /** The hold becomes what was spent, or is let go when the model was never asked. */
        const settle = (prepared: boolean) =>
          Effect.suspend(() => {
            if (call.model !== null) {
              return record(input.policy === "antigravity" ? "antigravity" : "gemini", call.model);
            }
            const release = call.held
              ? gasto.releaseReservation(usageId).pipe(Effect.ignoreCause)
              : Effect.void;
            return prepared
              ? release.pipe(Effect.andThen(record("local", "transcribe-cpp")))
              : release;
          });
        const removeWorkDir = () => {
          removeSoon(workDir);
          try {
            NodeFS.rmdirSync(recordingDir);
          } catch {
            // Another attempt at the same recording is still using it.
          }
        };

        // Cancelled while it was being checked: it must not take over from the attempt after it.
        if (attempt.signal.aborted) {
          return yield* screenError("cancelled", "The recording was cancelled.");
        }
        attempts.get(input.jobId)?.abort(new Error("Another attempt took over."));
        attempts.set(input.jobId, attempt);
        arriving.delete(input);
        const isCurrent = () => attempts.get(input.jobId) === attempt;
        const saveIfCurrent = (row: UpsertScreenRecording) =>
          writes.withPermits(1)(
            Effect.suspend(() =>
              isCurrent() ? store.upsert(row).pipe(Effect.asVoid) : Effect.void,
            ),
          );

        yield* saveIfCurrent({
          recordingId: input.jobId,
          threadId: input.threadId ?? null,
          messageId: null,
          status: "preparing",
          policy: input.policy,
          videoAttachmentId: null,
          timeline: trimmedTimeline,
          trimStartMs: trimStart,
          trimEndMs: trimEnd,
          message: null,
          fallbackReason: null,
          error: null,
        }).pipe(
          Effect.mapError((cause) =>
            screenError("storage", "Could not save recording state.", cause),
          ),
        );

        // Everything made on the way, so any failure, defect or disconnect undoes all of it.
        const momentAttachments: Array<ChatAttachment> = [];
        let videoAttachmentId: string | null = null;
        let abandoned = false;
        let delivered = false;
        const undo = (detail: string) =>
          Effect.sync(() => {
            abandoned = true;
            attempt.abort(new Error("The recording was abandoned."));
            removeAttachmentByIdSync(videoAttachmentId);
            for (const att of momentAttachments) removeAttachmentByIdSync(att.id);
            removePendingUploadIfOwned(input.videoRef);
            removePendingUploadIfOwned(input.audioRef);
            removeWorkDir();
          }).pipe(
            Effect.ensuring(
              saveIfCurrent({
                recordingId: input.jobId,
                threadId: input.threadId ?? null,
                messageId: null,
                status: "failed",
                policy: input.policy,
                videoAttachmentId: null,
                timeline: null,
                trimStartMs: trimStart,
                trimEndMs: trimEnd,
                message: null,
                fallbackReason: null,
                error: detail,
              }).pipe(Effect.ignore),
            ),
            Effect.ignoreCause,
          );

        return yield* Effect.gen(function* () {
          const geminiApiKey =
            input.policy === "gemini-if-connected" ? yield* resolveGeminiKey : null;
          const antigravityAvailable =
            input.policy === "antigravity"
              ? yield* Effect.promise(() => isAntigravityCliAvailable())
              : false;
          const effectiveSpeechOptions = resolveScreenSpeechOptions({
            speechOptions: input.speechOptions,
            language: input.language,
          });

          const prepared = yield* Effect.tryPromise({
            try: () =>
              runScreenRecordingPipeline({
                recordingId: input.jobId,
                videoPath,
                audioPath,
                timeline,
                policy: input.policy,
                ...(input.trimStartMs !== undefined ? { trimStartMs: input.trimStartMs } : {}),
                ...(input.trimEndMs !== undefined ? { trimEndMs: input.trimEndMs } : {}),
                language: effectiveSpeechOptions.speechLanguage,
                ...(input.textLanguage ? { textLanguage: input.textLanguage } : {}),
                ...(input.transcript ? { transcript: input.transcript } : {}),
                ...(input.editedTranscript !== undefined
                  ? { editedTranscript: input.editedTranscript }
                  : {}),
                ...(input.allowWithoutTranscript ? { allowWithoutTranscript: true } : {}),
                signal: attempt.signal,
                workDir,
                spend: {
                  hold: async (estimate) => {
                    const held = await runRuntime(
                      reservarOrcamentoDoEcra({
                        reservationId: usageId,
                        model: estimate.model,
                        estimatedInputTokens: estimate.inputTokens,
                        estimatedOutputTokens: estimate.outputTokens,
                      }).pipe(
                        Effect.provideService(JocaGasto.JocaGasto, gasto),
                        Effect.map((reservation) => reservation.allowed),
                        // Without knowing what is left, spending more is the one thing not to do.
                        Effect.catchCause((cause) =>
                          Effect.logWarning("Could not check the monthly budget", { cause }).pipe(
                            Effect.as(false),
                          ),
                        ),
                      ),
                    );
                    // Cancelled while it waited its turn: nothing will be sent, so nothing stays held.
                    if (attempt.signal.aborted && held) {
                      await runRuntime(gasto.releaseReservation(usageId).pipe(Effect.ignoreCause));
                      attempt.signal.throwIfAborted();
                    }
                    call.held = held;
                    return held;
                  },
                  sent: (model) => {
                    call.model = model;
                  },
                  used: (units) => {
                    call.units = units;
                  },
                },
                geminiApiKey,
                antigravityAvailable,
                transcribePcm16: async (pcm16) => {
                  const heard = await runRuntime(transcribePcm16(pcm16, effectiveSpeechOptions), {
                    signal: attempt.signal,
                  });
                  return { ...heard, modelLabel: "transcribe-cpp" };
                },
                ...(input.threadId
                  ? {
                      onFrameSaved: (momentId, variant, filePath) => {
                        if (abandoned) throw new Error("The recording was abandoned.");
                        const stored = copyIntoAttachments(input.threadId!, filePath, ".jpg");
                        if (!stored) return undefined;
                        momentAttachments.push({
                          type: "image",
                          id: ChatAttachmentId.make(stored.attachmentId),
                          name: `${momentId}-${variant}.jpg`,
                          mimeType: "image/jpeg",
                          sizeBytes: stored.sizeBytes,
                        });
                        return stored.attachmentId;
                      },
                    }
                  : {}),
              }).finally(() => {
                if (abandoned) removeWorkDir();
              }),
            catch: (cause) =>
              attempt.signal.aborted
                ? screenError("cancelled", "The recording was cancelled.")
                : isJocaScreenError(cause)
                  ? cause
                  : screenError("io", "The recording could not be prepared.", cause),
          }).pipe(
            Effect.tapError((error) =>
              Effect.logWarning("Could not prepare a screen recording", { error }),
            ),
          );

          // Once the message is in the chat its files must stay, so delivery and its record go together.
          return yield* Effect.gen(function* () {
            let sentMessageId: MessageId | null = null;
            let finalMessage = prepared.message;

            if (input.threadId) {
              const videoExt = NodePath.extname(prepared.finalVideoPath) || ".mp4";
              const storedVideo = copyIntoAttachments(
                input.threadId,
                prepared.finalVideoPath,
                videoExt,
              );
              if (storedVideo) {
                videoAttachmentId = storedVideo.attachmentId;
                finalMessage = scrubMessagePaths(finalMessage, videoAttachmentId);
              }

              if (input.sendToThread) {
                const chat = yield* threads
                  .getThreadShell(input.threadId)
                  .pipe(
                    Effect.mapError((cause) =>
                      screenError("unavailable", "Chat not found.", cause),
                    ),
                  );
                const newChat = chat ? undefined : input.newChat;
                if (!chat && !newChat) {
                  return yield* screenError("not-found", "Target chat was not found.");
                }
                const attachments: Array<ChatAttachment> = [];
                if (storedVideo) {
                  attachments.push({
                    type: "file",
                    id: ChatAttachmentId.make(storedVideo.attachmentId),
                    name: `screen-recording${videoExt}`,
                    mimeType: inferVideoMimeType(prepared.finalVideoPath),
                    sizeBytes: storedVideo.sizeBytes,
                  });
                }
                attachments.push(...momentAttachments);

                const overLimit = getProviderAttachmentLimitError(attachments);
                if (overLimit) return yield* screenError("invalid", overLimit);
                if (attempt.signal.aborted)
                  return yield* screenError("cancelled", "The recording was cancelled.");

                const msgId = MessageId.make(`joca-screen-${safeIdSegment(input.jobId)}`);
                const cannotDeliver = (cause: unknown) =>
                  screenError(
                    "unavailable",
                    "Could not deliver the screen recording to the chat.",
                    cause,
                  );
                if (newChat) {
                  // A refused launch stays refused under its id; once accepted, the chat exists.
                  const commandId = CommandId.make(`${msgId}-${NodeCrypto.randomUUID()}`);
                  const workspaceStrategy = yield* launches
                    .resolveClientWorkspaceStrategy({ ...newChat, commandId })
                    .pipe(Effect.mapError(cannotDeliver));
                  yield* launches
                    .checkWorktreeBase({ projectId: newChat.projectId, workspaceStrategy })
                    .pipe(Effect.mapError(cannotDeliver));
                  const { textoComMarcas } = finalMessage.mensagemChat;
                  yield* launches
                    .launch({
                      commandId,
                      threadId: input.threadId,
                      projectId: newChat.projectId,
                      title: chatTitleFrom(textoComMarcas),
                      generateTitle: true,
                      modelSelection: input.modelSelection ?? newChat.modelSelection,
                      runtimeMode: newChat.runtimeMode,
                      interactionMode: newChat.interactionMode,
                      workspaceStrategy,
                      ...(newChat.group ? { group: newChat.group } : {}),
                      initialMessage: { messageId: msgId, text: textoComMarcas, attachments },
                      createdBy: "user",
                      creationSource: "web",
                    })
                    .pipe(Effect.mapError(cannotDeliver));
                  sentMessageId = msgId;
                }
                // A send that died before it was recorded left the message in the chat under this id.
                const arrived =
                  chat && previous !== null
                    ? (yield* threads
                        .getMessagesById(input.threadId, [msgId])
                        .pipe(Effect.mapError(cannotDeliver))).has(msgId)
                    : false;
                if (arrived) sentMessageId = msgId;
                if (chat && !arrived) {
                  const firstCommandId = CommandId.make(msgId);
                  // Dispatch replays a refusal kept under the same id, so a retry after one needs a new id.
                  const refusedBefore =
                    (yield* threads.hasReceipt(firstCommandId)) &&
                    !(yield* threads.hasAcceptedReceipt(firstCommandId));
                  const commandId = refusedBefore
                    ? CommandId.make(`${msgId}-${NodeCrypto.randomUUID()}`)
                    : firstCommandId;
                  const { textoComMarcas } = finalMessage.mensagemChat;
                  const estado = yield* estadoDoFio(sql, input.threadId, pedidoEm);
                  // The recording stays with the person, who can send it again.
                  if (estado === "ilegivel") return yield* cannotDeliver("database");
                  if (estado === "parado") {
                    // Everything was stopped while it was being prepared: it goes on resume.
                    const mensagem = {
                      threadId: input.threadId,
                      id: msgId,
                      comando: commandId,
                      texto: textoComMarcas,
                      anexos: attachments,
                      ...(input.modelSelection ? { modelSelection: input.modelSelection } : {}),
                      de: "user" as const,
                    };
                    yield* guardarParaORetomar(
                      { tipo: "mensagem", ...mensagem },
                      enviarMensagem(threads, mensagem),
                    );
                    sentMessageId = msgId;
                  } else {
                    const sent = yield* threads
                      .sendToThread({
                        projectId: chat.projectId,
                        threadId: input.threadId,
                        commandId,
                        messageId: msgId,
                        text: textoComMarcas,
                        attachments,
                        mode: "queue",
                        ...(input.modelSelection ? { modelSelection: input.modelSelection } : {}),
                        createdBy: "user",
                        creationSource: "server",
                      })
                      .pipe(Effect.mapError(cannotDeliver));
                    sentMessageId = sent.message.id;
                  }
                }
                delivered = true;
              }
            } else {
              finalMessage = scrubMessagePaths(finalMessage, null);
            }

            yield* store
              .upsert({
                recordingId: input.jobId,
                threadId: input.threadId ?? null,
                messageId: sentMessageId,
                status: sentMessageId ? "sent" : "ready",
                policy: input.policy,
                videoAttachmentId,
                timeline: null,
                trimStartMs: trimStart,
                trimEndMs: trimEnd,
                message: finalMessage,
                fallbackReason: prepared.fallbackReason,
                error: null,
              })
              .pipe(
                Effect.mapError((cause) =>
                  screenError("storage", "Could not persist prepared recording.", cause),
                ),
                // The message is already in the chat: failing here would make the person send it twice.
                Effect.catch((error) =>
                  delivered
                    ? Effect.logWarning("Could not save a delivered screen recording", { error })
                    : Effect.fail(error),
                ),
              );

            // A locked file must not turn a delivered recording into an error.
            yield* Effect.sync(() => {
              removePendingUploadIfOwned(input.videoRef);
              removePendingUploadIfOwned(input.audioRef);
              removeWorkDir();
            }).pipe(Effect.ignoreCause);

            return {
              recordingId: input.jobId,
              moments: finalMessage.momentos,
              transcriptRef: finalMessage.transcricao.texto,
              message: finalMessage,
              sentMessageId,
              fallbackReason: prepared.fallbackReason,
            } satisfies JocaScreenPrepareResult;
          }).pipe(Effect.uninterruptible);
        }).pipe(
          Effect.onExit((exit) => {
            if (Exit.isSuccess(exit) || delivered) return Effect.void;
            const reason = Cause.squash(exit.cause);
            return undo(isJocaScreenError(reason) ? reason.detail : "Interrupted.");
          }),
          // After the undo, which stops the attempt, so nothing is asked once the hold is settled.
          Effect.onExit((exit) => settle(Exit.isSuccess(exit) || delivered)),
          Effect.ensuring(
            Effect.sync(() => {
              if (isCurrent()) attempts.delete(input.jobId);
            }),
          ),
        );
      },
      (effect, input) => effect.pipe(Effect.ensuring(Effect.sync(() => arriving.delete(input)))),
    ),

    get: Effect.fn("JocaEcra.get")(
      function* (input) {
        if (input.recordingId) {
          return yield* store.getById(input.recordingId);
        }
        if (input.messageId) {
          return yield* store.getByMessageId(input.messageId);
        }
        return null;
      },
      Effect.mapError((cause) => screenError("storage", "Could not read recording.", cause)),
    ),

    list: Effect.fn("JocaEcra.list")(function* (input) {
      const recordings = yield* store
        .listByThread(input.threadId)
        .pipe(
          Effect.mapError((cause) => screenError("storage", "Could not list recordings.", cause)),
        );
      return { recordings };
    }),

    deleteRecording: Effect.fn("JocaEcra.delete")(function* (input) {
      const removed = yield* store
        .deleteById(input.recordingId)
        .pipe(
          Effect.mapError((cause) => screenError("storage", "Could not delete recording.", cause)),
        );
      if (removed) {
        const expectedSegment = removed.threadId
          ? toSafeThreadAttachmentSegment(removed.threadId)
          : null;
        const ownedIds = [
          ...(removed.videoAttachmentId ? [removed.videoAttachmentId] : []),
          ...removed.momentAttachmentIds,
        ];
        for (const attId of ownedIds) {
          if (expectedSegment && parseThreadSegmentFromAttachmentId(attId) !== expectedSegment) {
            continue;
          }
          removeAttachmentByIdSync(attId);
        }
      }
      removeSoon(NodePath.join(recordingsRoot, safeIdSegment(input.recordingId)));
      return { deleted: removed !== null };
    }),
  });
});

export const layer = Layer.effect(JocaEcra, make);
