// oxlint-disable unicorn/require-post-message-target-origin -- Worker thread messages have no target origin.
import * as NodeWorkerThreads from "node:worker_threads";

import { rawAsset } from "../../../rawAsset.ts";
import { pcm16Mono, streamingMp3Encoder } from "../../../speech/synthesisAudio.ts";
import type { LocalSynthesisModel, SpeechSpan } from "../../../speech/localSynthesisWorker.ts";

type Reply =
  | { readonly type: "ready" }
  | { readonly type: "failed"; readonly error: string }
  | {
      readonly type: "audio";
      readonly id: number;
      readonly line: number;
      readonly samples: Float32Array;
      readonly rate: number;
    }
  | { readonly type: "done"; readonly id: number }
  | { readonly type: "error"; readonly id: number; readonly error: string };

export type TinyVocaPaths = {
  readonly modelPath: string;
  readonly configPath: string;
  readonly tables: Readonly<Record<string, string>>;
};

type Request = {
  readonly audio: (samples: Float32Array, rate: number, line: number) => void;
  readonly end: (error?: Error) => void;
};

/**
 * Tiny Voca in a worker thread, with the same face as the audio.cpp models: MP3 and PCM as each
 * sentence is made. Aborting `signal` stops the thread.
 */
export async function loadTinyVoca(
  options: TinyVocaPaths & {
    readonly threads: number;
    readonly signal: AbortSignal;
    /** The thread class; a test stands in for it. */
    readonly Worker?: typeof NodeWorkerThreads.Worker;
  },
): Promise<LocalSynthesisModel> {
  options.signal.throwIfAborted();
  const Worker = options.Worker ?? NodeWorkerThreads.Worker;
  const worker = new Worker(rawAsset("joca/voz/tinyVoca/worker.raw.cjs"), {
    eval: true,
    workerData: {
      baseUrl: import.meta.url,
      modelPath: options.modelPath,
      configPath: options.configPath,
      tables: options.tables,
      threads: options.threads,
      pronuncia: rawAsset("joca/voz/tinyVoca/vendor/pronuncia.raw.js"),
      subida: rawAsset("joca/voz/tinyVoca/vendor/subida.raw.js"),
    },
  });
  let alive = true;
  let nextId = 0;
  let current: (Request & { readonly id: number }) | undefined;
  const ready = Promise.withResolvers<void>();
  const stop = (error: Error) => {
    alive = false;
    ready.reject(error);
    current?.end(error);
    current = undefined;
  };
  worker.on("error", stop);
  worker.on("exit", (code) => stop(new Error(`The voice worker exited (${code}).`)));
  worker.on("message", (reply: Reply) => {
    if (reply.type === "ready") return ready.resolve();
    if (reply.type === "failed") return stop(new Error(reply.error));
    if (!current || reply.id !== current.id) return;
    if (reply.type === "audio") return current.audio(reply.samples, reply.rate, reply.line);
    const request = current;
    current = undefined;
    request.end(reply.type === "error" ? new Error(reply.error) : undefined);
  });
  const abort = () => void dispose();
  const dispose = async () => {
    // The signal outlives the worker: an idle unload must not keep it reachable.
    options.signal.removeEventListener("abort", abort);
    stop(new Error("The voice worker was released."));
    await worker.terminate();
  };
  options.signal.addEventListener("abort", abort, { once: true });
  try {
    await ready.promise;
  } catch (error) {
    await dispose().catch(() => undefined);
    throw error;
  }
  return {
    backend: "cpu",
    languages: ["pt"],
    get alive() {
      return alive;
    },
    stream: async (request, onAudio, onPcm) => {
      if (!alive) throw new Error("The voice worker stopped.");
      if (current) throw new Error("The voice worker is busy.");
      // Claimed before the first await, so a second stream cannot slip in.
      const id = nextId++;
      const done = Promise.withResolvers<void>();
      let encoder: Awaited<ReturnType<typeof streamingMp3Encoder>> | undefined;
      let encoding = Promise.resolve();
      const spans: ReadonlyArray<SpeechSpan> = request.lines;
      current = {
        id,
        audio: (samples, rate, line) => {
          encoding = encoding.then(async () => {
            encoder ??= await streamingMp3Encoder(rate, 1);
            const pcm = pcm16Mono(samples, 1);
            const { mp3 } = encoder.push(
              new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength),
            );
            const span = spans[line]!;
            onPcm?.(pcm, rate, { start: span.start, end: span.end });
            if (mp3.length) onAudio(mp3);
          });
        },
        end: (error) => (error ? done.reject(error) : done.resolve()),
      };
      worker.postMessage({
        type: "speak",
        id,
        lines: request.lines.map((line) => line.text),
        voice: request.options?.["voice_id"],
        speed: Number(request.options?.["speed"] ?? 1),
      });
      await done.promise;
      await encoding;
      const tail = encoder?.flush();
      if (tail?.length) onAudio(tail);
    },
    // Stops after the sentence in progress; the pending `stream` call then resolves.
    cancel: () => {
      if (alive) worker.postMessage({ type: "cancel", id: nextId - 1 });
    },
    dispose,
  };
}
