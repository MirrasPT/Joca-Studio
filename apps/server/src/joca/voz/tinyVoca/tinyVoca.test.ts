import * as NodeEvents from "node:events";
import type * as NodeWorkerThreads from "node:worker_threads";
import { expect, it, vi } from "vite-plus/test";

import { loadTinyVoca } from "./tinyVoca.ts";

// A worker that is ready at once: only its release is under test.
class Pronto extends NodeEvents.EventEmitter {
  constructor() {
    super();
    queueMicrotask(() => this.emit("message", { type: "ready" }));
  }
  terminate = async () => 0;
}

it("lets go of the caller's signal once the voice is released", async () => {
  const { signal } = new AbortController();
  const voice = await loadTinyVoca({
    modelPath: "model.onnx",
    configPath: "model.json",
    tables: {},
    threads: 1,
    signal,
    Worker: Pronto as unknown as typeof NodeWorkerThreads.Worker,
  });
  const largar = vi.spyOn(signal, "removeEventListener");
  await voice.dispose?.();
  expect(largar).toHaveBeenCalledWith("abort", expect.any(Function));
});
