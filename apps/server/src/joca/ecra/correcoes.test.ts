// oxlint-disable effecttsgo/node-builtin-import -- creates temporary video fixtures and asserts disk cleanup
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { it } from "@effect/vitest";
import {
  DEFAULT_SERVER_SETTINGS,
  JocaScreenError,
  MessageId,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
  WS_METHODS,
  type JocaScreenTimeline,
  type SpeechTranscriptionOptions,
} from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import { afterEach, describe, expect, vi } from "vite-plus/test";

import {
  createAttachmentId,
  createPendingAttachmentId,
  resolveAttachmentPathById,
} from "../../attachmentStore.ts";
import { layerLedger, layerRealLedger } from "../../../testkit/JocaGastoLedger.ts";
import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import * as ServerConfig from "../../config.ts";
import * as ThreadLaunch from "../../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import { runMigrations } from "../../persistence/Migrations.ts";
import migration192 from "../../persistence/Migrations/192_JocaScreenRecordings.ts";
import * as ServerSettings from "../../serverSettings.ts";
import * as SpeechModelStore from "../../speech/SpeechModelStore.ts";
import * as SpeechService from "../../speech/SpeechService.ts";
import { aoRetomar } from "../copias/espera.ts";
import { pararTudoDeTeste } from "../copias/parar.testkit.ts";
import * as JocaEcra from "./JocaEcra.ts";
import { cleanupScreenRecordingsForThread } from "./limpeza.ts";
import { ensureVideoUnderMaxBytes, isFfmpegAvailable } from "./video.ts";

const noLaunches = Layer.succeed(
  ThreadLaunch.ThreadLaunchService,
  {} as unknown as ThreadLaunch.ThreadLaunchService["Service"],
);
const noDownloads = Layer.succeed(SpeechModelStore.SpeechModelStore, {
  installedPath: () => Effect.undefined,
} as unknown as SpeechModelStore.SpeechModelStore["Service"]);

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

function generateTestVideo(outPath: string, durationSec: number): void {
  const res = NodeChildProcess.spawnSync(
    "ffmpeg",
    [
      "-y",
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      `testsrc2=size=640x360:rate=15:duration=${durationSec}`,
      "-f",
      "lavfi",
      "-i",
      `anullsrc=r=16000:cl=mono:d=${durationSec}`,
      "-c:v",
      "libx264",
      "-preset",
      "ultrafast",
      "-crf",
      "20",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-shortest",
      outPath,
    ],
    { encoding: "utf8" },
  );
  expect(res.status).toBe(0);
}

describe("joca/ecra corrections: size cap (3), disk cleanup (5), trim redaction (6)", () => {
  it.skipIf(!hasFfmpeg)("shrinks an over-limit video below maxBytes on CPU (point 3)", async () => {
    const tmp = makeTempDir("joca-ecra-size-");
    const bigPath = NodePath.join(tmp, "big.mp4");
    const smallPath = NodePath.join(tmp, "small.mp4");
    generateTestVideo(bigPath, 6);
    const originalBytes = NodeFS.statSync(bigPath).size;
    expect(originalBytes).toBeGreaterThan(150_000);

    // Force compression by setting a tight cap smaller than the original video.
    const cap = Math.max(90_000, Math.floor(originalBytes * 0.6));
    const resultPath = await ensureVideoUnderMaxBytes(bigPath, smallPath, 6000, cap);
    expect(resultPath).toBe(smallPath);
    expect(NodeFS.existsSync(smallPath)).toBe(true);
    expect(NodeFS.statSync(smallPath).size).toBeLessThan(originalBytes);
  });

  it.effect.skipIf(!hasFfmpeg)(
    "cleans workDir and original upload after prepare, purges cut segments from message/DB/screenList, and removes everything on chat deletion (points 5 & 6)",
    () =>
      Effect.gen(function* () {
        const tmp = makeTempDir("joca-ecra-full-");
        const stateDir = NodePath.join(tmp, "state");
        const attachmentsDir = NodePath.join(stateDir, "attachments");
        NodeFS.mkdirSync(attachmentsDir, { recursive: true });

        // Create a pending upload simulating the untrimmed recording (12 s).
        const pendingId = createPendingAttachmentId(".mp4");
        const pendingPath = NodePath.join(attachmentsDir, `${pendingId}.mp4`);
        generateTestVideo(pendingPath, 12);
        expect(NodeFS.existsSync(pendingPath)).toBe(true);

        const threadId = ThreadId.make("thread-trim-cleanup");
        const projectId = ProjectId.make("project-trim-cleanup");
        const sentPayloads: Array<{ text: string; attachmentIds: ReadonlyArray<string> }> = [];

        const mockConfig = Layer.succeed(ServerConfig.ServerConfig, {
          stateDir,
          attachmentsDir,
        } as unknown as ServerConfig.ServerConfig["Service"]);

        const mockSettings = Layer.succeed(ServerSettings.ServerSettingsService, {
          getSettings: Effect.succeed(DEFAULT_SERVER_SETTINGS),
        } as unknown as ServerSettings.ServerSettingsService["Service"]);

        const mockSecretStore = Layer.succeed(ServerSecretStore.ServerSecretStore, {
          get: () => Effect.succeedNone,
        } as unknown as ServerSecretStore.ServerSecretStore["Service"]);

        const mockSpeech = Layer.succeed(SpeechService.SpeechService, {
          transcribe: (
            _pcm: Uint8Array,
            _opts: unknown,
            _enc: unknown,
            onWords?: (words: ReadonlyArray<{ text: string; t0Ms: number; t1Ms: number }>) => void,
          ) => {
            // Return both valid trimmed words (0..6s) and out-of-bounds words that must be filtered.
            const words: ReadonlyArray<{ text: string; t0Ms: number; t1Ms: number }> = [
              { text: "Olha", t0Ms: 1200, t1Ms: 1500 },
              { text: "aqui", t0Ms: 2000, t1Ms: 2300 },
              { text: "no", t0Ms: 2400, t1Ms: 2550 },
              { text: "painel.", t0Ms: 2600, t1Ms: 3000 },
              { text: "segredo_cortado_fim", t0Ms: 9500, t1Ms: 9900 },
            ];
            onWords?.(words);
            return Effect.succeed("Olha aqui no painel. segredo_cortado_fim");
          },
        } as unknown as SpeechService.SpeechService["Service"]);

        const mockThreads = Layer.succeed(ThreadManagement.ThreadManagementService, {
          hasReceipt: () => Effect.succeed(false),
          hasAcceptedReceipt: () => Effect.succeed(false),
          getThreadShell: () => Effect.succeed({ projectId, id: threadId }),
          sendToThread: (req: {
            text: string;
            messageId: MessageId;
            attachments: ReadonlyArray<{ id: string }>;
          }) => {
            sentPayloads.push({
              text: req.text,
              attachmentIds: req.attachments.map((a) => a.id),
            });
            return Effect.succeed({ message: { id: req.messageId } });
          },
        } as unknown as ThreadManagement.ThreadManagementService["Service"]);

        const timelineWithSecretsInCutParts: JocaScreenTimeline = {
          width: 640,
          height: 360,
          durationMs: 12_000,
          appName: "SecretBankApp",
          windowTitle: "Banco Privado Confidencial",
          pageUrl: "https://banco-secreto.exemplo.pt/conta",
          samples: [
            // Cut start [0..2000ms) -> MUST NOT APPEAR ANYWHERE
            {
              tMs: 500,
              x: 100,
              y: 100,
              element: {
                app: "SecretBankApp",
                windowTitle: "Banco Privado Confidencial",
                selector: "#saldo-secreto",
                role: "div",
                text: "Saldo 99999",
              },
            },
            // Kept middle [2000..8000ms] -> shifted to [0..6000ms]
            {
              tMs: 3800,
              x: 320,
              y: 180,
              element: {
                app: "Joca Browser",
                windowTitle: "Painel Público - exemplo.pt",
                selector: "#btn-ok",
                role: "button",
                text: "Confirmar",
              },
            },
            {
              tMs: 4200,
              x: 321,
              y: 181,
              element: {
                app: "Joca Browser",
                windowTitle: "Painel Público - exemplo.pt",
                selector: "#btn-ok",
                role: "button",
                text: "Confirmar",
              },
            },
            {
              tMs: 4700,
              x: 320,
              y: 180,
              element: {
                app: "Joca Browser",
                windowTitle: "Painel Público - exemplo.pt",
                selector: "#btn-ok",
                role: "button",
                text: "Confirmar",
              },
            },
            // Cut end (8000..12000ms] -> MUST NOT APPEAR ANYWHERE
            {
              tMs: 10_500,
              x: 500,
              y: 300,
              element: {
                app: "OutroSegredoApp",
                windowTitle: "Palavra-passe Secreta Final",
                selector: "#btn-transferir-tudo",
                role: "button",
                text: "Transferir tudo",
              },
            },
          ],
          clicks: [
            {
              tMs: 800,
              x: 100,
              y: 100,
              button: "left",
              element: {
                app: "SecretBankApp",
                windowTitle: "Banco Privado Confidencial",
                selector: "#saldo-secreto",
                text: "Saldo 99999",
              },
            },
            {
              tMs: 4000,
              x: 320,
              y: 180,
              button: "left",
              element: {
                app: "Joca Browser",
                windowTitle: "Painel Público - exemplo.pt",
                selector: "#btn-ok",
                role: "button",
                text: "Confirmar",
              },
            },
            {
              tMs: 10_600,
              x: 500,
              y: 300,
              button: "left",
              element: {
                app: "OutroSegredoApp",
                windowTitle: "Palavra-passe Secreta Final",
                selector: "#btn-transferir-tudo",
                text: "Transferir tudo",
              },
            },
          ],
        };

        const dbLayer = NodeSqliteClient.layer({ filename: ":memory:" });
        const fullLayer = Layer.mergeAll(
          dbLayer,
          mockConfig,
          JocaEcra.layer.pipe(
            Layer.provide(
              Layer.mergeAll(
                dbLayer,
                mockConfig,
                mockSettings,
                mockSecretStore,
                mockSpeech,
                mockThreads,
                noLaunches,
                noDownloads,
                layerLedger(),
              ),
            ),
          ),
        );

        yield* Effect.gen(function* () {
          yield* migration192;
          const ecra = yield* JocaEcra.JocaEcra;
          const sql = yield* SqlClient.SqlClient;

          const result = yield* ecra.prepare({
            jobId: "rec-trim-check",
            threadId,
            videoRef: pendingId,
            timeline: timelineWithSecretsInCutParts,
            policy: "local",
            trimStartMs: 2000,
            trimEndMs: 8000,
            sendToThread: true,
          });

          // Point 5: temp workDir AND untrimmed pending upload MUST be gone from disk!
          const workDir = NodePath.join(stateDir, "joca-ecra", "rec-trim-check");
          expect(NodeFS.existsSync(workDir)).toBe(false);
          expect(NodeFS.existsSync(pendingPath)).toBe(false);

          // Final attachments MUST exist in attachmentsDir.
          expect(sentPayloads).toHaveLength(1);
          expect(sentPayloads[0]!.attachmentIds.length).toBeGreaterThanOrEqual(1);
          for (const attId of sentPayloads[0]!.attachmentIds) {
            expect(
              resolveAttachmentPathById({ attachmentsDir, attachmentId: attId }),
            ).not.toBeNull();
          }

          // Point 5 & 6: Inspect raw SQLite row AND `screenList` / `screenGet`.
          const columns = yield* sql<{ readonly name: string }>`
            PRAGMA table_info(joca_screen_recordings)
          `;
          const columnNames = columns.map((c) => c.name);
          expect(columnNames).not.toContain("video_path");
          expect(columnNames).not.toContain("audio_path");

          const [rawRow] = yield* sql<{
            timeline_json: string | null;
            result_json: string | null;
          }>`SELECT timeline_json, result_json FROM joca_screen_recordings WHERE recording_id = 'rec-trim-check'`;
          expect(rawRow?.timeline_json).toBeNull();

          const listed = yield* ecra.list({ threadId });
          expect(listed.recordings).toHaveLength(1);

          // Point 6: NONE of the cut strings, titles, selectors, URLs or words may leak anywhere!
          const serializedAll = JSON.stringify({
            result,
            listed,
            sent: sentPayloads[0],
            rawRow,
          });
          for (const forbidden of [
            "Banco Privado Confidencial",
            "SecretBankApp",
            "banco-secreto.exemplo.pt",
            "saldo-secreto",
            "Saldo 99999",
            "OutroSegredoApp",
            "Palavra-passe Secreta Final",
            "btn-transferir-tudo",
            "Transferir tudo",
            "segredo_cortado_fim",
          ]) {
            expect(serializedAll).not.toContain(forbidden);
          }
          // Surviving content MUST be present.
          expect(serializedAll).toContain("Painel Público - exemplo.pt");
          expect(serializedAll).toContain("Confirmar");

          // Point 5: Chat deletion cleans up SQLite row AND every attachment file on disk!
          yield* cleanupScreenRecordingsForThread(threadId);
          const afterDeleteList = yield* ecra.list({ threadId });
          expect(afterDeleteList.recordings).toHaveLength(0);
          for (const attId of sentPayloads[0]!.attachmentIds) {
            expect(resolveAttachmentPathById({ attachmentsDir, attachmentId: attId })).toBeNull();
          }

          // Round 2 Point 2: `joca.screenSaveDraft` and `joca.screenRecover` are gone, and
          // `deleteRecording` only deletes server-created attachments + `joca-ecra/<id>/`.
          const wsMethods = WS_METHODS as Record<string, string>;
          expect(wsMethods.jocaScreenSaveDraft).toBeUndefined();
          expect(wsMethods.jocaScreenRecover).toBeUndefined();

          const prepared2Id = createPendingAttachmentId(".mp4");
          const prepared2Path = NodePath.join(attachmentsDir, `${prepared2Id}.mp4`);
          generateTestVideo(prepared2Path, 3);
          const rec2 = yield* ecra.prepare({
            jobId: "rec-del-owned",
            threadId,
            videoRef: prepared2Id,
            timeline: { width: 640, height: 360, durationMs: 3000, samples: [], clicks: [] },
            policy: "local",
            sendToThread: false,
          });
          const rec2VideoId = rec2.message.gravacao.videoAttachmentId!;
          expect(
            resolveAttachmentPathById({ attachmentsDir, attachmentId: rec2VideoId }),
          ).not.toBeNull();
          const delRes = yield* ecra.deleteRecording({ recordingId: "rec-del-owned" });
          expect(delRes.deleted).toBe(true);
          expect(
            resolveAttachmentPathById({ attachmentsDir, attachmentId: rec2VideoId }),
          ).toBeNull();
          expect(yield* ecra.get({ recordingId: "rec-del-owned" })).toBeNull();
        }).pipe(Effect.provide(fullLayer));
      }),
  );

  it.effect.skipIf(!hasFfmpeg)(
    "passes 'auto' language and user speechOptions faithfully to SpeechService (round 2 point 4)",
    () =>
      Effect.gen(function* () {
        const tmp = makeTempDir("joca-ecra-speech-");
        const stateDir = NodePath.join(tmp, "state");
        const attachmentsDir = NodePath.join(stateDir, "attachments");
        NodeFS.mkdirSync(attachmentsDir, { recursive: true });

        const pendingId1 = createPendingAttachmentId(".mp4");
        generateTestVideo(NodePath.join(attachmentsDir, `${pendingId1}.mp4`), 3);
        const pendingId2 = createPendingAttachmentId(".mp4");
        generateTestVideo(NodePath.join(attachmentsDir, `${pendingId2}.mp4`), 3);

        const observedOptions: Array<SpeechTranscriptionOptions> = [];
        const threadId = ThreadId.make("thread-speech-opts");
        const projectId = ProjectId.make("project-speech-opts");

        const mockConfig = Layer.succeed(ServerConfig.ServerConfig, {
          stateDir,
          attachmentsDir,
        } as unknown as ServerConfig.ServerConfig["Service"]);
        const mockSettings = Layer.succeed(ServerSettings.ServerSettingsService, {
          getSettings: Effect.succeed(DEFAULT_SERVER_SETTINGS),
        } as unknown as ServerSettings.ServerSettingsService["Service"]);
        const mockSecretStore = Layer.succeed(ServerSecretStore.ServerSecretStore, {
          get: () => Effect.succeedNone,
        } as unknown as ServerSecretStore.ServerSecretStore["Service"]);
        const mockSpeech = Layer.succeed(SpeechService.SpeechService, {
          transcribe: (_pcm: Uint8Array, opts: SpeechTranscriptionOptions) => {
            observedOptions.push(opts);
            return Effect.succeed("Look here");
          },
        } as unknown as SpeechService.SpeechService["Service"]);
        const mockThreads = Layer.succeed(ThreadManagement.ThreadManagementService, {
          hasReceipt: () => Effect.succeed(false),
          hasAcceptedReceipt: () => Effect.succeed(false),
          getThreadShell: () => Effect.succeed({ projectId, id: threadId }),
          sendToThread: (req: { messageId: MessageId }) =>
            Effect.succeed({ message: { id: req.messageId } }),
        } as unknown as ThreadManagement.ThreadManagementService["Service"]);

        const dbLayer = NodeSqliteClient.layer({ filename: ":memory:" });
        const fullLayer = Layer.mergeAll(
          dbLayer,
          mockConfig,
          JocaEcra.layer.pipe(
            Layer.provide(
              Layer.mergeAll(
                dbLayer,
                mockConfig,
                mockSettings,
                mockSecretStore,
                mockSpeech,
                mockThreads,
                noLaunches,
                noDownloads,
                layerLedger(),
              ),
            ),
          ),
        );

        yield* Effect.gen(function* () {
          yield* migration192;
          const ecra = yield* JocaEcra.JocaEcra;

          // 1) Explicit user speechOptions with "auto" + custom vocabulary.
          yield* ecra.prepare({
            jobId: "rec-speech-1",
            threadId,
            videoRef: pendingId1,
            timeline: { width: 640, height: 360, durationMs: 3000, samples: [], clicks: [] },
            policy: "local",
            speechOptions: {
              speechLanguage: "auto",
              speechTranslateToEnglish: true,
              speechCustomWords: [
                { term: "JocaStudio", aliases: ["joca studio"] },
                { term: "Antigravity", aliases: [] },
              ],
              speechRemoveFillerWords: true,
              speechSilenceFiltering: true,
            },
            sendToThread: false,
          });

          // 2) Omitted options must still default to "auto", NEVER hardcoded "pt".
          yield* ecra.prepare({
            jobId: "rec-speech-2",
            threadId,
            videoRef: pendingId2,
            timeline: { width: 640, height: 360, durationMs: 3000, samples: [], clicks: [] },
            policy: "local",
            sendToThread: false,
          });

          expect(observedOptions).toHaveLength(2);
          expect(observedOptions[0]!.speechLanguage).toBe("auto");
          expect(observedOptions[0]!.speechTranslateToEnglish).toBe(true);
          expect(observedOptions[0]!.speechCustomWords).toEqual([
            { term: "JocaStudio", aliases: ["joca studio"] },
            { term: "Antigravity", aliases: [] },
          ]);
          expect(observedOptions[0]!.speechRemoveFillerWords).toBe(true);
          expect(observedOptions[0]!.speechSilenceFiltering).toBe(true);

          expect(observedOptions[1]!.speechLanguage).toBe("auto");
        }).pipe(Effect.provide(fullLayer));
      }),
  );

  it.effect.skipIf(!hasFfmpeg)(
    "cleans orphan moment/video attachments and marks status 'failed' when delivery fails (round 2 point 5)",
    () =>
      Effect.gen(function* () {
        const tmp = makeTempDir("joca-ecra-fail-");
        const stateDir = NodePath.join(tmp, "state");
        const attachmentsDir = NodePath.join(stateDir, "attachments");
        NodeFS.mkdirSync(attachmentsDir, { recursive: true });

        const pendingId = createPendingAttachmentId(".mp4");
        generateTestVideo(NodePath.join(attachmentsDir, `${pendingId}.mp4`), 4);

        const threadId = ThreadId.make("thread-fail-cleanup");
        const projectId = ProjectId.make("project-fail-cleanup");

        const mockConfig = Layer.succeed(ServerConfig.ServerConfig, {
          stateDir,
          attachmentsDir,
        } as unknown as ServerConfig.ServerConfig["Service"]);
        const mockSettings = Layer.succeed(ServerSettings.ServerSettingsService, {
          getSettings: Effect.succeed(DEFAULT_SERVER_SETTINGS),
        } as unknown as ServerSettings.ServerSettingsService["Service"]);
        const mockSecretStore = Layer.succeed(ServerSecretStore.ServerSecretStore, {
          get: () => Effect.succeedNone,
        } as unknown as ServerSecretStore.ServerSecretStore["Service"]);
        const mockSpeech = Layer.succeed(SpeechService.SpeechService, {
          transcribe: (
            _pcm: Uint8Array,
            _opts: unknown,
            _enc: unknown,
            onWords?: (words: ReadonlyArray<{ text: string; t0Ms: number; t1Ms: number }>) => void,
          ) => {
            onWords?.([{ text: "look", t0Ms: 1000, t1Ms: 1400 }]);
            return Effect.succeed("look");
          },
        } as unknown as SpeechService.SpeechService["Service"]);
        const mockThreads = Layer.succeed(ThreadManagement.ThreadManagementService, {
          hasReceipt: () => Effect.succeed(false),
          hasAcceptedReceipt: () => Effect.succeed(false),
          getThreadShell: () => Effect.succeed({ projectId, id: threadId }),
          sendToThread: () =>
            Effect.fail(
              new JocaScreenError({
                reason: "unavailable",
                detail: "Simulated delivery failure",
              }),
            ),
        } as unknown as ThreadManagement.ThreadManagementService["Service"]);

        const dbLayer = NodeSqliteClient.layer({ filename: ":memory:" });
        const fullLayer = Layer.mergeAll(
          dbLayer,
          mockConfig,
          JocaEcra.layer.pipe(
            Layer.provide(
              Layer.mergeAll(
                dbLayer,
                mockConfig,
                mockSettings,
                mockSecretStore,
                mockSpeech,
                mockThreads,
                noLaunches,
                noDownloads,
                layerLedger(),
              ),
            ),
          ),
        );

        yield* Effect.gen(function* () {
          yield* migration192;
          const ecra = yield* JocaEcra.JocaEcra;

          const exit = yield* Effect.exit(
            ecra.prepare({
              jobId: "rec-delivery-fail",
              threadId,
              videoRef: pendingId,
              timeline: {
                width: 640,
                height: 360,
                durationMs: 4000,
                samples: [{ tMs: 1200, x: 200, y: 150 }],
                clicks: [{ tMs: 1200, x: 200, y: 150, button: "left" }],
              },
              policy: "local",
              sendToThread: true,
            }),
          );
          expect(exit._tag).toBe("Failure");

          // Row MUST be marked 'failed', NOT stuck in 'preparing'!
          const row = yield* ecra.get({ recordingId: "rec-delivery-fail" });
          expect(row?.status).toBe("failed");
          expect(row?.error).toBeTruthy();

          // Zero orphan files in attachmentsDir and workDir removed.
          expect(NodeFS.readdirSync(attachmentsDir)).toEqual([]);
          expect(NodeFS.existsSync(NodePath.join(stateDir, "joca-ecra", "rec-delivery-fail"))).toBe(
            false,
          );
        }).pipe(Effect.provide(fullLayer));
      }),
  );

  const makeHarness = (options: {
    readonly transcribe?: Effect.Effect<string>;
    readonly threads: Record<string, unknown>;
    readonly launches?: Record<string, unknown>;
    /** The real ledger, a connected Gemini key and the settings as they are when asked. */
    readonly gemini?: () => typeof DEFAULT_SERVER_SETTINGS;
  }) => {
    const stateDir = NodePath.join(makeTempDir("joca-ecra-retry-"), "state");
    const attachmentsDir = NodePath.join(stateDir, "attachments");
    NodeFS.mkdirSync(attachmentsDir, { recursive: true });
    const dbLayer = NodeSqliteClient.layer({ filename: ":memory:" });
    const settingsLayer = Layer.succeed(ServerSettings.ServerSettingsService, {
      getSettings: Effect.sync(() => options.gemini?.() ?? DEFAULT_SERVER_SETTINGS),
    } as unknown as ServerSettings.ServerSettingsService["Service"]);
    const mocks = Layer.mergeAll(
      dbLayer,
      noDownloads,
      options.gemini
        ? layerRealLedger().pipe(Layer.provide(Layer.merge(dbLayer, settingsLayer)))
        : layerLedger(),
      Layer.succeed(ServerConfig.ServerConfig, {
        stateDir,
        attachmentsDir,
      } as unknown as ServerConfig.ServerConfig["Service"]),
      settingsLayer,
      Layer.succeed(ServerSecretStore.ServerSecretStore, {
        get: () =>
          options.gemini
            ? Effect.succeedSome(new TextEncoder().encode("test-key"))
            : Effect.succeedNone,
      } as unknown as ServerSecretStore.ServerSecretStore["Service"]),
      Layer.succeed(SpeechService.SpeechService, {
        transcribe: () => options.transcribe ?? Effect.succeed("look"),
      } as unknown as SpeechService.SpeechService["Service"]),
      Layer.succeed(
        ThreadManagement.ThreadManagementService,
        options.threads as unknown as ThreadManagement.ThreadManagementService["Service"],
      ),
      Layer.succeed(
        ThreadLaunch.ThreadLaunchService,
        (options.launches ?? {}) as unknown as ThreadLaunch.ThreadLaunchService["Service"],
      ),
    );
    return {
      attachmentsDir,
      layer: Layer.merge(dbLayer, JocaEcra.layer.pipe(Layer.provide(mocks))),
      upload: () => {
        const id = createPendingAttachmentId(".mp4");
        generateTestVideo(NodePath.join(attachmentsDir, `${id}.mp4`), 2);
        return id;
      },
    };
  };
  const retryThread = ThreadId.make("thread-retry");
  const retryInput = (videoRef: string) => ({
    jobId: "rec-retry",
    threadId: retryThread,
    videoRef,
    timeline: {
      width: 640,
      height: 360,
      durationMs: 2000,
      samples: [],
      clicks: [{ tMs: 1000, x: 200, y: 150, button: "left" as const }],
    },
    policy: "local" as const,
    sendToThread: true,
  });

  it.effect.skipIf(!hasFfmpeg)(
    "a retry gets past a refused send and never repeats a delivered one",
    () =>
      Effect.gen(function* () {
        const sent: Array<string> = [];
        const harness = makeHarness({
          threads: {
            getThreadShell: () =>
              Effect.succeed({ projectId: ProjectId.make("p"), id: retryThread }),
            hasReceipt: (id: string) => Effect.succeed(sent.includes(id)),
            hasAcceptedReceipt: () => Effect.succeed(false),
            getMessagesById: () => Effect.succeed(new Map()),
            sendToThread: (req: { commandId: string; messageId: MessageId }) => {
              // Like the orchestrator: the first command is refused, and stays refused under its id.
              const refused = sent.length === 0 || sent[0] === req.commandId;
              sent.push(req.commandId);
              return refused
                ? Effect.fail(new JocaScreenError({ reason: "unavailable", detail: "refused" }))
                : Effect.succeed({ message: { id: req.messageId } });
            },
          },
        });
        yield* Effect.gen(function* () {
          yield* migration192;
          const ecra = yield* JocaEcra.JocaEcra;
          expect((yield* Effect.exit(ecra.prepare(retryInput(harness.upload()))))._tag).toBe(
            "Failure",
          );
          const delivered = yield* ecra.prepare(retryInput(harness.upload()));
          const files = NodeFS.readdirSync(harness.attachmentsDir).toSorted();
          const again = yield* ecra.prepare(retryInput(harness.upload()));
          expect(sent).toHaveLength(2);
          expect(again.sentMessageId).toBe(delivered.sentMessageId);
          expect(NodeFS.readdirSync(harness.attachmentsDir).toSorted()).toEqual(files);
        }).pipe(Effect.provide(harness.layer));
      }),
  );

  it.effect.skipIf(!hasFfmpeg)(
    "a recording being prepared when everything stops goes on resume, once",
    () =>
      Effect.gen(function* () {
        const sent: Array<string> = [];
        const db: { sql?: SqlClient.SqlClient; scope?: Scope.Scope } = {};
        const harness = makeHarness({
          // The person stops everything while the voice is being heard.
          transcribe: Effect.suspend(() =>
            Effect.gen(function* () {
              yield* TestClock.adjust("1 second");
              const now = DateTime.formatIso(yield* DateTime.now);
              yield* pararTudoDeTeste("owner", [retryThread], now);
              return "look";
            }).pipe(
              Effect.provideService(SqlClient.SqlClient, db.sql!),
              Effect.provideService(Scope.Scope, db.scope!),
              Effect.orDie,
            ),
          ),
          threads: {
            getThreadShell: () =>
              Effect.succeed({ projectId: ProjectId.make("p"), id: retryThread }),
            hasReceipt: () => Effect.succeed(false),
            sendToThread: (req: { messageId: MessageId }) => {
              sent.push(req.messageId);
              return Effect.succeed({ message: { id: req.messageId } });
            },
          },
        });
        yield* Effect.gen(function* () {
          yield* migration192;
          db.sql = yield* SqlClient.SqlClient;
          db.scope = yield* Scope.Scope;
          yield* db.sql`
            CREATE TABLE assistants_control (
              singleton INTEGER, suspended_at TEXT, suspended_by TEXT, updated_at TEXT
            )
          `;
          const antes = new Set(aoRetomar);
          const ecra = yield* JocaEcra.JocaEcra;
          const pronta = yield* ecra.prepare(retryInput(harness.upload()));
          expect(sent).toEqual([]);
          expect(NodeFS.readdirSync(harness.attachmentsDir)).not.toEqual([]);

          const esperam = [...aoRetomar].filter((efeito) => !antes.has(efeito));
          yield* Effect.forEach(esperam, (efeito) => efeito, { discard: true });
          expect(sent).toEqual([pronta.sentMessageId]);
        }).pipe(Effect.scoped, Effect.provide(harness.layer));
      }),
  );

  it.effect.skipIf(!hasFfmpeg)("a recording made in a new chat starts that chat", () =>
    Effect.gen(function* () {
      const launched: Array<ThreadLaunch.ThreadLaunchInput> = [];
      const harness = makeHarness({
        threads: { getThreadShell: () => Effect.succeed(null) },
        launches: {
          resolveClientWorkspaceStrategy: (input: { workspaceStrategy: unknown }) =>
            Effect.succeed(input.workspaceStrategy),
          checkWorktreeBase: () => Effect.void,
          launch: (input: ThreadLaunch.ThreadLaunchInput) => {
            launched.push(input);
            return Effect.succeed({});
          },
        },
      });
      yield* Effect.gen(function* () {
        yield* migration192;
        const ecra = yield* JocaEcra.JocaEcra;
        const sent = yield* ecra.prepare({
          ...retryInput(harness.upload()),
          newChat: {
            projectId: ProjectId.make("p"),
            modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "chosen" },
            runtimeMode: "approval-required",
            interactionMode: "default",
            workspaceStrategy: { type: "root", branch: "main" },
          },
        });
        expect(launched).toHaveLength(1);
        expect(launched[0]).toMatchObject({
          threadId: retryThread,
          runtimeMode: "approval-required",
          workspaceStrategy: { type: "root", branch: "main" },
          initialMessage: { messageId: sent.sentMessageId, text: expect.stringContaining("look") },
        });
        expect((yield* ecra.get({ recordingId: "rec-retry" }))?.status).toBe("sent");
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect.skipIf(!hasFfmpeg)(
    "a cancel that arrives while the request is still being checked stops it",
    () =>
      Effect.gen(function* () {
        const asked = yield* Deferred.make<void>();
        const answer = yield* Deferred.make<void>();
        let checking = false;
        const sent: Array<string> = [];
        const harness = makeHarness({
          threads: {
            getThreadShell: () =>
              checking
                ? Deferred.succeed(asked, undefined).pipe(
                    Effect.andThen(Deferred.await(answer)),
                    Effect.as(null),
                  )
                : Effect.succeed({ projectId: ProjectId.make("p"), id: retryThread }),
            hasReceipt: () => Effect.succeed(false),
            hasAcceptedReceipt: () => Effect.succeed(false),
            getMessagesById: () => Effect.succeed(new Map()),
            sendToThread: (req: { commandId: string }) => {
              sent.push(req.commandId);
              return Effect.fail(new JocaScreenError({ reason: "unavailable", detail: "refused" }));
            },
          },
        });
        yield* Effect.gen(function* () {
          yield* migration192;
          const ecra = yield* JocaEcra.JocaEcra;
          yield* Effect.exit(ecra.prepare(retryInput(harness.upload())));
          checking = true;
          const retry = yield* Effect.forkChild(
            Effect.flip(
              ecra.prepare({
                ...retryInput(harness.upload()),
                threadId: ThreadId.make("thread-other"),
              }),
            ),
          );
          yield* Deferred.await(asked);
          expect(yield* ecra.cancel({ jobId: "rec-retry" })).toEqual({ cancelled: true });
          yield* Deferred.succeed(answer, undefined);
          expect((yield* Fiber.join(retry)).reason).toBe("cancelled");
          expect(sent).toHaveLength(1);
        }).pipe(Effect.provide(harness.layer));
      }),
  );

  it.effect.skipIf(!hasFfmpeg)(
    "a request cancelled while being checked does not stop the one that came after it",
    () =>
      Effect.gen(function* () {
        const asked = yield* Deferred.make<void>();
        const answer = yield* Deferred.make<void>();
        const sending = yield* Deferred.make<void>();
        const deliver = yield* Deferred.make<void>();
        let sends = 0;
        let looks = 0;
        const harness = makeHarness({
          threads: {
            getThreadShell: () => {
              const shell = { projectId: ProjectId.make("p"), id: retryThread };
              // The first request waits while it is checked, the one after it just before sending.
              if (sends === 0) return Effect.succeed(shell);
              looks += 1;
              if (looks === 1) {
                return Deferred.succeed(asked, undefined).pipe(
                  Effect.andThen(Deferred.await(answer)),
                  Effect.as(null),
                );
              }
              return Deferred.succeed(sending, undefined).pipe(
                Effect.andThen(Deferred.await(deliver)),
                Effect.as(shell),
              );
            },
            hasReceipt: () => Effect.succeed(false),
            hasAcceptedReceipt: () => Effect.succeed(false),
            getMessagesById: () => Effect.succeed(new Map()),
            sendToThread: (req: { messageId: MessageId }) => {
              sends += 1;
              return sends === 1
                ? Effect.fail(new JocaScreenError({ reason: "unavailable", detail: "refused" }))
                : Effect.succeed({ message: { id: req.messageId } });
            },
          },
        });
        yield* Effect.gen(function* () {
          yield* migration192;
          const ecra = yield* JocaEcra.JocaEcra;
          yield* Effect.exit(ecra.prepare(retryInput(harness.upload())));
          const cancelled = yield* Effect.forkChild(
            Effect.flip(
              ecra.prepare({
                ...retryInput(harness.upload()),
                threadId: ThreadId.make("thread-other"),
              }),
            ),
          );
          yield* Deferred.await(asked);
          yield* ecra.cancel({ jobId: "rec-retry" });
          const after = yield* Effect.forkChild(ecra.prepare(retryInput(harness.upload())));
          yield* Deferred.await(sending);
          yield* Deferred.succeed(answer, undefined);
          expect((yield* Fiber.join(cancelled)).reason).toBe("cancelled");
          yield* Deferred.succeed(deliver, undefined);
          expect((yield* Fiber.join(after)).sentMessageId).toBeTruthy();
          expect((yield* ecra.get({ recordingId: "rec-retry" }))?.status).toBe("sent");
        }).pipe(Effect.provide(harness.layer));
      }),
  );

  it.effect.skipIf(!hasFfmpeg)(
    "a disconnect halfway leaves no files and no recording stuck in 'preparing'",
    () =>
      Effect.gen(function* () {
        let listening = yield* Deferred.make<void>();
        const attemptFolders = new Set<string>();
        const harness = makeHarness({
          transcribe: Effect.suspend(() => {
            for (const name of NodeFS.readdirSync(recordingDir)) attemptFolders.add(name);
            return Deferred.succeed(listening, undefined).pipe(Effect.andThen(Effect.never));
          }),
          threads: {},
        });
        const recordingDir = NodePath.join(harness.attachmentsDir, "..", "joca-ecra", "rec-retry");
        yield* Effect.gen(function* () {
          yield* migration192;
          const ecra = yield* JocaEcra.JocaEcra;
          // The abandoned attempt may still be writing, so the second one must not share its folder.
          for (const attempts of [1, 2]) {
            listening = yield* Deferred.make<void>();
            const fiber = yield* Effect.forkChild(ecra.prepare(retryInput(harness.upload())));
            yield* Deferred.await(listening);
            yield* Fiber.interrupt(fiber);
            expect(attemptFolders.size).toBe(attempts);
            expect((yield* ecra.get({ recordingId: "rec-retry" }))?.status).toBe("failed");
            expect(NodeFS.readdirSync(harness.attachmentsDir)).toEqual([]);
            expect(NodeFS.existsSync(recordingDir)).toBe(false);
          }
        }).pipe(Effect.provide(harness.layer));
      }),
  );

  it.effect.skipIf(!hasFfmpeg)(
    "an attempt that lost its place never marks the new one as failed",
    () =>
      Effect.gen(function* () {
        const calls = [yield* Deferred.make<void>(), yield* Deferred.make<void>()];
        let call = 0;
        const harness = makeHarness({
          transcribe: Effect.suspend(() =>
            Deferred.succeed(calls[call++]!, undefined).pipe(Effect.andThen(Effect.never)),
          ),
          threads: {},
        });
        yield* Effect.gen(function* () {
          yield* migration192;
          const ecra = yield* JocaEcra.JocaEcra;
          const first = yield* Effect.forkChild(
            Effect.flip(ecra.prepare(retryInput(harness.upload()))),
          );
          yield* Deferred.await(calls[0]!);
          const second = yield* Effect.forkChild(
            Effect.flip(ecra.prepare(retryInput(harness.upload()))),
          );
          // The new attempt stops the old one, which must finish without touching the record.
          expect((yield* Fiber.join(first)).reason).toBe("cancelled");
          yield* Deferred.await(calls[1]!);
          expect((yield* ecra.get({ recordingId: "rec-retry" }))?.status).toBe("preparing");
          expect(yield* ecra.cancel({ jobId: "rec-retry" })).toEqual({ cancelled: true });
          expect((yield* Fiber.join(second)).reason).toBe("cancelled");
          expect((yield* ecra.get({ recordingId: "rec-retry" }))?.status).toBe("failed");
        }).pipe(Effect.provide(harness.layer));
      }),
  );

  const newChat = {
    projectId: ProjectId.make("p"),
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "chosen" },
    runtimeMode: "approval-required" as const,
    interactionMode: "default" as const,
    workspaceStrategy: { type: "root" as const, branch: "main" },
  };
  const launchWith = (
    launch: (input: ThreadLaunch.ThreadLaunchInput) => Effect.Effect<unknown, JocaScreenError>,
  ) => ({
    resolveClientWorkspaceStrategy: (input: { workspaceStrategy: unknown }) =>
      Effect.succeed(input.workspaceStrategy),
    checkWorktreeBase: () => Effect.void,
    launch,
  });
  const chatMock = (exists: (id: ThreadId) => boolean, messages: ReadonlySet<MessageId>) => {
    const sent: Array<MessageId> = [];
    return {
      sent,
      threads: {
        getThreadShell: (id: ThreadId) =>
          Effect.succeed(exists(id) ? { projectId: newChat.projectId, id } : null),
        hasReceipt: () => Effect.succeed(false),
        hasAcceptedReceipt: () => Effect.succeed(false),
        getMessagesById: (_: ThreadId, ids: ReadonlyArray<MessageId>) =>
          Effect.succeed(new Map(ids.filter((id) => messages.has(id)).map((id) => [id, {}]))),
        sendToThread: (req: { messageId: MessageId }) => {
          sent.push(req.messageId);
          return Effect.succeed({ message: { id: req.messageId } });
        },
      },
    };
  };

  it.effect.skipIf(!hasFfmpeg)(
    "a recording whose new chat never started can be sent from another one",
    () =>
      Effect.gen(function* () {
        const other = ThreadId.make("thread-other");
        const existing = new Set([other]);
        const chat = chatMock((id) => existing.has(id), new Set());
        const harness = makeHarness({
          threads: chat.threads,
          launches: launchWith(() =>
            Effect.fail(new JocaScreenError({ reason: "unavailable", detail: "refused" })),
          ),
        });
        yield* Effect.gen(function* () {
          yield* migration192;
          const ecra = yield* JocaEcra.JocaEcra;
          yield* Effect.flip(ecra.prepare({ ...retryInput(harness.upload()), newChat }));
          const elsewhere = () => ({ ...retryInput(harness.upload()), threadId: other });
          // While its chat exists, the recording stays that chat's.
          existing.add(retryThread);
          expect((yield* Effect.flip(ecra.prepare(elsewhere()))).reason).toBe("invalid");
          existing.delete(retryThread);
          expect((yield* ecra.prepare(elsewhere())).sentMessageId).not.toBeNull();
          // Delivered, it is never sent to a second chat.
          expect((yield* Effect.flip(ecra.prepare(retryInput(harness.upload())))).reason).toBe(
            "invalid",
          );
        }).pipe(Effect.provide(harness.layer));
      }),
  );

  it.effect.skipIf(!hasFfmpeg)(
    "a retry after the server died does not repeat the message a new chat already has",
    () =>
      Effect.gen(function* () {
        const inChat = new Set<MessageId>();
        const chat = chatMock(() => inChat.size > 0, inChat);
        const harness = makeHarness({
          threads: chat.threads,
          launches: launchWith((input) => {
            inChat.add(input.initialMessage!.messageId!);
            return Effect.succeed({});
          }),
        });
        yield* Effect.gen(function* () {
          yield* migration192;
          const ecra = yield* JocaEcra.JocaEcra;
          const sql = yield* SqlClient.SqlClient;
          const first = yield* ecra.prepare({ ...retryInput(harness.upload()), newChat });
          // The server died before it recorded that the message went.
          yield* sql`UPDATE joca_screen_recordings SET status = 'failed', message_id = NULL, result_json = NULL`;
          const again = yield* ecra.prepare(retryInput(harness.upload()));
          expect(chat.sent).toEqual([]);
          expect(again.sentMessageId).toBe(first.sentMessageId);
          expect((yield* ecra.get({ recordingId: "rec-retry" }))?.status).toBe("sent");
        }).pipe(Effect.provide(harness.layer));
      }),
  );

  it.effect("a Google key of the system is not a key connected in the app", () =>
    Effect.gen(function* () {
      vi.stubEnv("GEMINI_API_KEY", "from-the-system");
      vi.stubEnv("GOOGLE_API_KEY", "from-the-system");
      const ecra = yield* JocaEcra.JocaEcra;
      expect((yield* ecra.status).geminiConnected).toBe(false);
    }).pipe(
      Effect.provide(makeHarness({ threads: {} }).layer),
      Effect.ensuring(Effect.sync(() => vi.unstubAllEnvs())),
    ),
  );

  it.effect("only takes a fresh upload as the video, never a path or another chat's file", () =>
    Effect.gen(function* () {
      const harness = makeHarness({ threads: {} });
      const foreign = createAttachmentId("thread-other", ".mp4")!;
      NodeFS.writeFileSync(NodePath.join(harness.attachmentsDir, `${foreign}.mp4`), "other chat");
      yield* Effect.gen(function* () {
        yield* migration192;
        const ecra = yield* JocaEcra.JocaEcra;
        const draft = NodePath.join(harness.attachmentsDir, "..", "joca-ecra", "x", "trimmed.mp4");
        NodeFS.mkdirSync(NodePath.dirname(draft), { recursive: true });
        NodeFS.writeFileSync(draft, "work in progress");
        for (const videoRef of [foreign, draft]) {
          const error = yield* Effect.flip(ecra.prepare(retryInput(videoRef)));
          expect(error.reason).toBe("not-found");
        }
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect.skipIf(!hasFfmpeg)(
    "holds the spending cap around Gemini, and settles each attempt once",
    () => {
      let capMinorUnits = 0;
      let uploadFails = false;
      const fetched: Array<string> = [];
      vi.stubGlobal("fetch", async (url: string | URL | Request) => {
        const href = String(url);
        fetched.push(href);
        if (href.endsWith("/upload/v1beta/files")) {
          return new Response("", {
            status: uploadFails ? 500 : 200,
            headers: { "x-goog-upload-url": "https://upload.example.invalid/1" },
          });
        }
        if (href === "https://upload.example.invalid/1") {
          return Response.json({ file: { name: "files/a", uri: "files/a", state: "ACTIVE" } });
        }
        if (href.endsWith("/v1beta/interactions")) {
          return Response.json({
            output_text: '{"texto_corrigido":"look","momentos":[]}',
            usage: { total_input_tokens: 400, total_output_tokens: 20, total_thought_tokens: 5 },
          });
        }
        return new Response("");
      });
      const harness = makeHarness({
        threads: {},
        gemini: () => ({
          ...DEFAULT_SERVER_SETTINGS,
          jocaApiKeys: [{ id: "k", variable: "GEMINI_API_KEY", enabled: true }] as never,
          jocaPerson: {
            jocaMonthlyBudget: {
              value: JSON.stringify({
                currency: "USD",
                minorUnits: capMinorUnits,
                action: "fallback",
              }),
              revision: 1,
              updatedAt: "2026-12-01T00:00:00.000Z",
            },
          },
        }),
      });
      return Effect.gen(function* () {
        yield* runMigrations();
        const ecra = yield* JocaEcra.JocaEcra;
        const sql = yield* SqlClient.SqlClient;
        const prepare = (jobId: string) => {
          const { threadId: _, ...input } = retryInput(harness.upload());
          return ecra.prepare({ ...input, jobId, policy: "gemini-if-connected" });
        };
        const ledger = Effect.gen(function* () {
          const uses = yield* sql<{ billing: string; input: number; output: number }>`
            SELECT billing, input_tokens AS input, output_tokens AS output
            FROM joca_usage_records ORDER BY rowid
          `;
          const held = yield* sql`SELECT reservation_id FROM joca_budget_reservations`;
          return {
            uses: uses.map((use) => [use.billing, use.input, use.output]),
            held: held.length,
          };
        });

        // No room: nothing leaves the computer, and the message says why.
        const refused = yield* prepare("rec-cap-1");
        expect(fetched).toEqual([]);
        expect(refused.fallbackReason).toContain("spending cap");
        expect(refused.message.mensagemChat.textoComMarcas).toContain("spending cap");
        expect(yield* ledger).toEqual({ uses: [["free", null, null]], held: 0 });

        capMinorUnits = 500;
        const paid = yield* prepare("rec-cap-2");
        expect(paid.fallbackReason).toBeNull();
        expect(yield* ledger).toEqual({
          uses: [
            ["free", null, null],
            ["paid", 400, 25],
          ],
          held: 0,
        });

        // The model is never asked: the hold is let go and the attempt costs nothing.
        uploadFails = true;
        yield* prepare("rec-cap-3");
        expect(yield* ledger).toEqual({
          uses: [
            ["free", null, null],
            ["paid", 400, 25],
            ["free", null, null],
          ],
          held: 0,
        });
      }).pipe(
        Effect.provide(harness.layer),
        Effect.ensuring(Effect.sync(() => vi.unstubAllGlobals())),
      );
    },
  );
});
