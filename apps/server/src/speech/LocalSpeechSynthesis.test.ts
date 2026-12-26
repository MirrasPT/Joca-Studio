// oxlint-disable effecttsgo/node-builtin-import -- Reads the checksum list and searches the sources.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { it } from "@effect/vitest";
import {
  AUDIO_CPP_ESPEAK_DATA,
  AUDIO_CPP_VERSION,
  AUDIO_CPP_VOICE_CLIPS,
  audioCppRuntime,
} from "@t3tools/audio-cpp";
import { WORD_TIMING_MODEL_ID } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { REPO_VERSOES, URL_DESCARREGAR } from "@t3tools/shared/jocaVersoes";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import { expect, vi } from "vite-plus/test";
import * as ServerConfig from "../config.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as LocalSpeechSynthesis from "./LocalSpeechSynthesis.ts";
import * as SpeechModelStore from "./SpeechModelStore.ts";

// The first detector never answers, and refuses a second question meanwhile, like the real worker.
const turn = { loads: 0, asked: (): void => {} };
const loadTurnDetector = async () => {
  const stuck = turn.loads++ === 0;
  let alive = true;
  let busy = false;
  return {
    get alive() {
      return alive;
    },
    detect: () => {
      if (busy) return Promise.reject(new Error("Speech process is busy."));
      if (!stuck) return Promise.resolve(0.9);
      busy = true;
      turn.asked();
      return new Promise<number>(() => {});
    },
    dispose: async () => {
      alive = false;
    },
  };
};

/** Runs `body` against the service, with an extracted runtime unless `runtime` is false. */
const withService = <A, E>(
  store: Partial<SpeechModelStore.SpeechModelStore["Service"]>,
  body: (
    service: LocalSpeechSynthesis.LocalSpeechSynthesis["Service"],
  ) => Effect.Effect<A, E, never>,
  options: { readonly runtime?: boolean } = {},
) =>
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const runtime = path.join(
      config.stateDir,
      "speech",
      "runtime",
      `audio-cpp-${AUDIO_CPP_VERSION}-darwin-arm64`,
    );
    if (options.runtime !== false) {
      yield* fs.makeDirectory(path.join(runtime, "libs"), { recursive: true });
      yield* fs.writeFileString(path.join(runtime, ".t3-complete"), AUDIO_CPP_VERSION);
      yield* fs.writeFileString(path.join(runtime, "libs", "libaudiocpp.0.1.0.dylib"), "");
    }
    return yield* body(yield* LocalSpeechSynthesis.LocalSpeechSynthesis);
  }).pipe(
    Effect.provide(
      LocalSpeechSynthesis.layer.pipe(
        Layer.provide(
          Layer.succeed(
            SpeechModelStore.SpeechModelStore,
            SpeechModelStore.SpeechModelStore.of({
              isReady: () => Effect.succeed(false),
              installedPath: () => Effect.undefined,
              download: () => Effect.succeed("/unused"),
              link: () => Effect.succeed([]),
              linkedFrom: () => Effect.undefined,
              remove: () => Effect.void,
              ...store,
            }),
          ),
        ),
        Layer.provide(ServerSettings.ServerSettingsService.layerTest()),
        Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "t3-local-speech-" })),
        Layer.provide(NodeCrypto.layerSecureRandom),
        Layer.provideMerge(NodeServices.layer),
      ),
    ),
    Effect.provideService(HostProcess.Platform, "darwin"),
    Effect.provideService(HostProcess.Architecture, "arm64"),
    Effect.provideService(LocalSpeechSynthesis.TurnDetectorLoader, loadTurnDetector),
  );

const repository = NodePath.resolve(import.meta.dirname, "../../../..");

it("downloads the engine, its data and the voices from our release, as the checksum list says", () => {
  const list = NodeFS.readFileSync(
    NodePath.join(repository, "packages/audio-cpp/SHA256SUMS"),
    "utf8",
  ).split(/\r?\n/);
  const builds = ["darwin", "linux", "win32"].flatMap((platform) =>
    ["arm64", "x64"].map((architecture) => audioCppRuntime(platform, architecture)!),
  );
  for (const file of [...builds, AUDIO_CPP_ESPEAK_DATA, ...Object.values(AUDIO_CPP_VOICE_CLIPS)]) {
    expect(file.url).toBe(`${URL_DESCARREGAR}audio-${AUDIO_CPP_VERSION}/${file.filename}`);
    // The publish check compares the release with this list.
    expect(list).toContain(`${file.sha256}  ${file.filename}`);
  }
});

it("has no download from the T3 Code account in anything that ships", () => {
  const search = NodeChildProcess.spawnSync(
    "git",
    [
      "grep",
      "-nIE",
      "-e",
      String.raw`https?://[^"' )]*(github\.com|githubusercontent\.com|github\.com/repos)/pingdotgg/`,
      // The engine's old repository, however it is written.
      "-e",
      String.raw`pingdotgg/audio\.cpp`,
      // A repository name in a variable that a URL is then built from.
      "-e",
      "(^|[=:])[[:space:]]*[\"'`]pingdotgg/",
      "--",
      "apps",
      "packages",
      ":!*.test.*",
      ":!*.story.*",
      ":!*.md",
      ":!*.ndjson",
      ":!*/testkit/*",
      ":!*/benchmarks/*",
    ],
    { cwd: repository, encoding: "utf8" },
  );
  // git grep exits with 1 when nothing matches.
  expect({ status: search.status, found: search.stdout }).toEqual({ status: 1, found: "" });
});

it.effect("counts only the files an install still needs in its download size", () =>
  withService(
    {
      isReady: (file) =>
        Effect.succeed(file.id !== REPO_VERSOES && !file.filename.endsWith("-alba.safetensors")),
    },
    (service) =>
      Effect.gen(function* () {
        const runtime = audioCppRuntime("darwin", "arm64")!.size;
        const { models } = yield* service.catalog;
        expect(Object.fromEntries(models.map((model) => [model.id, model.install]))).toMatchObject({
          "kokoro-82m": { state: "downloadable", size: runtime + AUDIO_CPP_ESPEAK_DATA.size },
          "supertonic-3": { state: "downloadable", size: runtime },
          "pocket-tts-english": { state: "downloadable", size: runtime + 6_194_424 },
          // Each language has its own voice files.
          "pocket-tts-french": { state: "downloadable", size: runtime + 6_244_152 },
        });
      }),
    { runtime: false },
  ),
);

it.effect("links a model file already on this machine instead of downloading it", () =>
  Effect.gen(function* () {
    let linked = false;
    const download = vi.fn(() => Effect.succeed("/unused"));
    yield* withService(
      {
        download,
        link: (models, source) =>
          Effect.sync(() => {
            linked = source === "~/models";
            return linked ? models : [];
          }),
        isReady: () => Effect.sync(() => linked),
        linkedFrom: () => Effect.sync(() => (linked ? "/Users/me/models/model.gguf" : undefined)),
      },
      (service) =>
        Effect.gen(function* () {
          expect(yield* Effect.flip(service.link("~/elsewhere"))).toMatchObject({
            _tag: "LocalSynthesisModelNotFound",
          });
          const { models } = yield* service.link("~/models");
          expect(models[0]?.install).toMatchObject({
            state: "installed",
            linkedFrom: "/Users/me/models/model.gguf",
          });
          expect(download).not.toHaveBeenCalled();
        }),
    );
  }),
);

it.effect("completes the model a linked file belongs to, not another installed model", () =>
  Effect.gen(function* () {
    let linked: ReadonlyArray<SpeechModelStore.ModelFile> = [];
    const downloaded: Array<string> = [];
    yield* withService(
      {
        download: (file) => Effect.sync(() => (downloaded.push(file.filename), "/unused")),
        link: (files) =>
          Effect.sync(
            () => (linked = files.filter((file) => file.filename.endsWith("-alba.safetensors"))),
          ),
        isReady: (file) =>
          Effect.sync(() => file.filename.startsWith("supertonic") || linked.includes(file)),
      },
      (service) =>
        Effect.gen(function* () {
          yield* service.link("~/voices");
          expect(downloaded).toContain("PocketTTS-GGUF/english/pocket-tts-english-q8_0.gguf");
        }),
    );
  }),
);

it.effect("joins a second download of the same model instead of starting another install", () =>
  Effect.gen(function* () {
    const started = yield* Deferred.make<void>();
    const release = yield* Deferred.make<void>();
    const download = vi.fn(() =>
      Deferred.succeed(started, undefined).pipe(
        Effect.andThen(Deferred.await(release)),
        Effect.as("/unused"),
      ),
    );
    yield* withService({ download }, (service) =>
      Effect.gen(function* () {
        const first = yield* Effect.forkChild(service.download("supertonic-3"));
        const second = yield* Effect.forkChild(service.download("supertonic-3"));
        yield* Deferred.await(started);
        yield* Deferred.succeed(release, undefined);
        yield* Fiber.join(first);
        yield* Fiber.join(second);
        expect(download).toHaveBeenCalledTimes(1);
      }),
    );
  }),
);

it.effect("refuses a download or link while a removal deletes the shared runtime", () =>
  Effect.gen(function* () {
    const removing = yield* Deferred.make<void>();
    const release = yield* Deferred.make<void>();
    const download = vi.fn(() => Effect.succeed("/unused"));
    const linked = vi.fn();
    const link = () => Effect.sync(() => (linked(), []));
    yield* withService(
      {
        download,
        link,
        remove: () =>
          Deferred.succeed(removing, undefined).pipe(Effect.andThen(Deferred.await(release))),
      },
      (service) =>
        Effect.gen(function* () {
          const removal = yield* Effect.forkChild(service.remove("supertonic-3"));
          yield* Deferred.await(removing);
          expect(yield* Effect.flip(service.download("supertonic-3"))).toMatchObject({
            _tag: "LocalSynthesisBusy",
          });
          expect(yield* Effect.flip(service.link("~/models"))).toMatchObject({
            _tag: "LocalSynthesisBusy",
          });
          yield* Deferred.succeed(release, undefined);
          yield* Fiber.join(removal);
          expect(download).not.toHaveBeenCalled();
          expect(linked).not.toHaveBeenCalled();
        }),
    );
  }),
);

it.effect("keeps eSpeak data and voice clips while another installed model reads them", () =>
  Effect.gen(function* () {
    const removed: Array<string> = [];
    const installed = ["kokoro-82m", "Qwen3-TTS-12Hz-1.7B-Base", "CosyVoice3"];
    yield* withService(
      {
        isReady: (file) =>
          Effect.succeed(
            !file.filename.startsWith("Piper") &&
              !file.filename.startsWith("Qwen3-TTS-12Hz-0.6B") &&
              (installed.some((name) => file.filename.toLowerCase().includes(name.toLowerCase())) ||
                file.id === REPO_VERSOES),
          ),
        remove: (file) => Effect.sync(() => void removed.push(file.filename)),
      },
      (service) =>
        Effect.gen(function* () {
          yield* service.remove("piper-lessac");
          yield* service.remove("qwen3-tts-0.6b");
          expect(removed).toEqual([
            "Piper-TTS-GGUF/piper-en-us-lessac-medium-orig.gguf",
            "Qwen3-TTS-12Hz-0.6B-Base-GGUF/qwen3-tts-12hz-0.6b-base-q8_0.gguf",
          ]);
        }),
    );
  }),
);

it.effect(
  "installs and removes the word timing model like a model, with the runtime it needs",
  () =>
    Effect.gen(function* () {
      const ready = new Set<string>();
      const removed: Array<string> = [];
      yield* withService(
        {
          isReady: (file) => Effect.sync(() => ready.has(file.filename)),
          installedPath: (file) =>
            Effect.sync(() => (ready.has(file.filename) ? `/models/${file.filename}` : undefined)),
          download: (file) => Effect.sync(() => (ready.add(file.filename), "/unused")),
          remove: (file) =>
            Effect.sync(() => {
              ready.delete(file.filename);
              removed.push(file.filename);
            }),
        },
        (service) =>
          Effect.gen(function* () {
            expect(yield* service.wordTiming).toEqual({ state: "downloadable", size: 205_171_744 });
            yield* service.download(WORD_TIMING_MODEL_ID);
            expect(yield* service.wordTiming).toEqual({ state: "installed", size: 205_171_744 });
            // No installed voice uses the runtime, so removing the model removes it too.
            yield* service.remove(WORD_TIMING_MODEL_ID);
            expect(removed).toEqual(["mms-forced-aligner-q4_k.gguf"]);
            expect(yield* service.wordTiming).toEqual({
              state: "downloadable",
              size: 205_171_744 + audioCppRuntime("darwin", "arm64")!.size,
            });
          }),
      );
    }),
);

it.effect("asks a new turn detector after a caller gave up on a slow answer", () =>
  withService({ installedPath: () => Effect.succeed("/models/turn.gguf") }, (service) =>
    Effect.gen(function* () {
      const asked = Promise.withResolvers<void>();
      turn.asked = () => asked.resolve();
      const first = yield* Effect.forkChild(service.detectTurn(new Float32Array(16)));
      yield* Effect.promise(() => asked.promise);
      yield* Fiber.interrupt(first);
      expect(yield* service.detectTurn(new Float32Array(16))).toBe(0.9);
    }),
  ),
);
