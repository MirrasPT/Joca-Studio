// oxlint-disable unicorn/require-post-message-target-origin -- Worker thread messages have no target origin.
// Tiny Voca on ONNX Runtime, after the model's JavaScript demo (docs/worker.js, Apache-2.0): the
// same phonemizer, the same splitting of long sentences and the same rise at the end of questions.
(async () => {
  const { parentPort, workerData } = await import("node:worker_threads");
  const { createRequire } = await import("node:module");
  const { readFileSync } = await import("node:fs");
  // The vendored files are scripts that export through `module`.
  const script = (source) => {
    const module = { exports: {} };
    new Function("module", source)(module);
    return module.exports;
  };
  let ort, phonemizer, rise, config, session;
  try {
    ort = createRequire(workerData.baseUrl)("onnxruntime-node");
    ort.env.logLevel = "error";
    phonemizer = script(workerData.pronuncia);
    rise = script(workerData.subida);
    const table = (name) => readFileSync(workerData.tables[name], "utf8");
    phonemizer.definirAbertas(table("abertas"));
    phonemizer.definirTabelas({
      pronunciadas: table("pronunciadas"),
      brpt: table("brpt"),
      trema: table("trema"),
      ao90: table("ao90"),
      acentos: table("acentos"),
    });
    config = JSON.parse(readFileSync(workerData.configPath, "utf8"));
    if (JSON.stringify(config.symbols) !== JSON.stringify(phonemizer.SIMBOLOS))
      throw new Error("The phonemizer and the voice model disagree on the symbols.");
    session = await ort.InferenceSession.create(workerData.modelPath, {
      executionProviders: ["cpu"],
      graphOptimizationLevel: "all",
      intraOpNumThreads: workerData.threads,
      interOpNumThreads: 1,
    });
  } catch (error) {
    parentPort.postMessage({ type: "failed", error: String(error?.message ?? error) });
    return;
  }

  // One utterance holds at most `max_tokens`; a longer sentence is cut at commas, then at words.
  const fit = (sentence) => {
    const result = phonemizer.fichas(sentence);
    if (!result) return [];
    if (result.ids.length <= config.max_tokens - 12) return [result];
    const pieces = sentence.split(/(?<=[,;:—])\s+/);
    if (pieces.length > 1) return pieces.flatMap(fit);
    const words = sentence.split(" ");
    if (words.length < 2) return [];
    const half = Math.ceil(words.length / 2);
    return [...fit(words.slice(0, half).join(" ")), ...fit(words.slice(half).join(" "))];
  };

  // Gaussian noise for the oscillator, seeded per utterance.
  const noiseOf = (length, seed) => {
    let a = (seed + 0x9e3779b9) >>> 0;
    const random = () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const noise = new Float32Array(length);
    for (let i = 0; i < length; i += 2) {
      const r = Math.sqrt(-2 * Math.log(1 - random()));
      const angle = 2 * Math.PI * random();
      noise[i] = r * Math.cos(angle);
      if (i + 1 < length) noise[i + 1] = r * Math.sin(angle);
    }
    return noise;
  };

  // Frames per token allowed for in the first pass' noise.
  const SPARE_FRAMES = 16;
  const synthesize = async (phones, voice, speed, rises, seed) => {
    const count = phones.ids.length;
    const integers = (values) =>
      new ort.Tensor(
        "int64",
        BigInt64Array.from(values, (value) => BigInt(value)),
        [1, count],
      );
    const scalar = (value) => new ort.Tensor("float32", Float32Array.of(value), [1]);
    const frames = (values) => new ort.Tensor("float32", values, [1, values.length]);
    const run = (noise, offset, boost) =>
      session.run({
        tokens: integers(phones.ids),
        stress: integers(phones.acento),
        voice: new ort.Tensor("int64", BigInt64Array.of(BigInt(voice)), [1]),
        speed: scalar(speed),
        pitch_shift: scalar(0),
        pitch_range: scalar(1),
        noise: new ort.Tensor("float32", noise, [1, noise.length]),
        pitch_offset: frames(offset),
        voice_boost: frames(boost),
      });
    const none = new Float32Array(1);
    const length = Math.min(config.max_frames, Math.ceil((SPARE_FRAMES * count) / speed) + 64);
    let noise = noiseOf(config.hop * length, seed);
    let first;
    try {
      first = await run(noise, none, none);
    } catch {
      // More frames than allowed for: the whole noise the model can use.
      noise = noiseOf(config.hop * config.max_frames, seed);
      first = await run(noise, none, none);
    }
    const durations = Array.from(first.durations.data, Number);
    const samples = durations.reduce((sum, value) => sum + value, 0) * config.hop;
    const predicted = {
      pitch: first.pitch.data,
      voicing: first.voicing.data,
      energy: first.energy.data,
      voice_ratio: first.voice_ratio.data,
      durations,
    };
    const raised = rises ? rise.desvioSubida(predicted, phones.ids, phones.acento, config) : null;
    if (!raised) return first.audio.data.slice(0, samples);
    const heard = await run(noise, raised.desvio, none);
    const audio = heard.audio.data.slice(0, samples);
    if (!config.voice_boost.speakers.includes(config.voices[voice])) return audio;
    if (rise.ouveSe(audio, heard.f0.data, raised.troco, predicted.voicing, config)) return audio;
    const boost = rise.reforcoQuadros(
      predicted.voice_ratio,
      predicted.voicing,
      raised.troco,
      config,
    );
    const louder = async (scale) => {
      const scaled = scale === 1 ? boost : boost.map((x) => Math.fround(x * Math.fround(scale)));
      return (await run(noise, raised.desvio, scaled)).audio.data.slice(0, samples);
    };
    return (await rise.reforcar(audio, louder, config)).onda;
  };

  // The model sometimes goes past full scale, which would clip in 16 bits.
  const PEAK = 0.99;
  const limitPeak = (samples) => {
    let loudest = 0;
    for (const sample of samples) loudest = Math.max(loudest, Math.abs(sample));
    if (loudest > PEAK) for (let i = 0; i < samples.length; i++) samples[i] *= PEAK / loudest;
  };

  // A short breath after each sentence, so the last syllable is never clipped by the player.
  const TAIL_SECONDS = 0.12;
  let cancelled = -1;
  let queue = Promise.resolve();
  const speak = async ({ id, lines, voice, speed }) => {
    const index = Math.max(0, config.voices.indexOf(voice));
    let seed = 0;
    try {
      for (let line = 0; line < lines.length; line++) {
        const utterances = fit(lines[line]);
        const question = rise.simNao(lines[line]);
        for (let part = 0; part < utterances.length; part++) {
          if (cancelled >= id) return parentPort.postMessage({ type: "done", id });
          const last = part === utterances.length - 1;
          const spoken = await synthesize(utterances[part], index, speed, question && last, seed++);
          limitPeak(spoken);
          const tail = last ? Math.round(config.sample_rate * TAIL_SECONDS) : 0;
          const samples = new Float32Array(spoken.length + tail);
          samples.set(spoken);
          parentPort.postMessage({ type: "audio", id, line, samples, rate: config.sample_rate }, [
            samples.buffer,
          ]);
        }
      }
      parentPort.postMessage({ type: "done", id });
    } catch (error) {
      parentPort.postMessage({ type: "error", id, error: String(error?.message ?? error) });
    }
  };
  parentPort.on("message", (message) => {
    if (message.type === "cancel") cancelled = Math.max(cancelled, message.id);
    else queue = queue.then(() => speak(message));
  });
  parentPort.postMessage({ type: "ready" });
})();
