/** The voice of a screen recording as 16 kHz mono PCM, so it becomes text without FFmpeg. */
import { encodeSpeechPcm16 } from "@t3tools/shared/speech";

import workletUrl from "~/speech/pcmWorklet.ts?worker&url";

/** 16 kHz mono, 16 bits a sample. */
export const VOICE_BYTES_PER_MS = 32;
const SAMPLES_PER_MS = 16;
/** Two seconds a part, like the video. */
const PART_SAMPLES = 32_000;

/**
 * Keeps the voice on the clock of the video. The microphone counts its own samples while it runs;
 * only its start and each pause need the clock, since those are where the two can come apart.
 */
export function alignVoiceToClock(clock: {
  readonly now: () => number;
  readonly isPaused: () => boolean;
}) {
  let written = 0;
  let aligned = false;
  return (samples: Float32Array): Float32Array | null => {
    if (clock.isPaused()) {
      aligned = false;
      return null;
    }
    let out = samples;
    if (!aligned) {
      const gap = Math.round(clock.now() * SAMPLES_PER_MS) - samples.length - written;
      if (gap > 0) {
        out = new Float32Array(gap + samples.length);
        out.set(samples, gap);
      } else if (gap < 0) {
        out = samples.subarray(Math.min(samples.length, -gap));
      }
      aligned = out.length > 0;
    }
    written += out.length;
    return out;
  };
}

export interface VoiceCapture {
  readonly stop: () => Promise<void>;
}

export async function captureVoice(
  stream: MediaStream,
  clock: Parameters<typeof alignVoiceToClock>[0],
  onPart: (pcm16: Uint8Array<ArrayBuffer>) => void,
): Promise<VoiceCapture | null> {
  if (typeof AudioWorkletNode === "undefined") return null;
  const context = new AudioContext();
  try {
    await context.audioWorklet.addModule(workletUrl);
    await context.resume();
  } catch {
    void context.close().catch(() => undefined);
    return null;
  }
  const node = new AudioWorkletNode(context, "t3-pcm-capture", { channelCount: 1 });
  const align = alignVoiceToClock(clock);
  let pending: Array<Float32Array> = [];
  let pendingSamples = 0;
  const publish = () => {
    if (pendingSamples === 0) return;
    const part = new Float32Array(pendingSamples);
    let offset = 0;
    for (const samples of pending) {
      part.set(samples, offset);
      offset += samples.length;
    }
    pending = [];
    pendingSamples = 0;
    onPart(encodeSpeechPcm16(part));
  };
  const flushed = Promise.withResolvers<void>();
  node.port.onmessage = ({ data }: MessageEvent<Float32Array | number | "stopped">) => {
    if (data === "stopped") {
      flushed.resolve();
    } else if (data instanceof Float32Array) {
      const samples = align(data);
      if (!samples || samples.length === 0) return;
      pending.push(samples);
      pendingSamples += samples.length;
      if (pendingSamples >= PART_SAMPLES) publish();
    }
  };
  node.addEventListener("processorerror", () => flushed.resolve());
  const source = context.createMediaStreamSource(stream);
  source.connect(node);
  node.port.postMessage("start", []);
  return {
    async stop() {
      if (context.state === "running") {
        node.port.postMessage("stop", []);
        await flushed.promise;
      }
      publish();
      source.disconnect();
      node.disconnect();
      node.port.close();
      await context.close().catch(() => undefined);
    },
  };
}
