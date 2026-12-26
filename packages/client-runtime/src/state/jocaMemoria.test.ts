import {
  EnvironmentId,
  JOCA_MEMORY_LIMITS,
  type JocaMemoryState,
  type JocaMemorySyncCopy,
} from "@t3tools/contracts";
import {
  EMPTY_MEMORY,
  joinMemories,
  memoryStateId,
  viewMemory,
  writeMemory,
} from "@t3tools/shared/jocaMemoria";
import { expect, it } from "vite-plus/test";

import { createMemorySync, type MemoryCopies } from "./jocaMemoriaSync.ts";

const desk = EnvironmentId.make("desk");
const laptop = EnvironmentId.make("laptop");
const limit = JOCA_MEMORY_LIMITS.owner;

function world(keys: ReadonlyArray<string>) {
  const held = new Map([desk, laptop].map((id) => [id, new Map<string, JocaMemoryState>()]));
  const online = new Set([desk, laptop]);
  let kept: MemoryCopies = {};
  let writes = 0;
  let reads = 0;
  /** The longest fact the laptop takes. */
  let longest = Infinity;
  let failing = 0;
  const waiting: Array<{ readonly run: () => void; readonly ms: number }> = [];
  const stateOf = (id: EnvironmentId, key: string) => held.get(id)!.get(key) ?? EMPTY_MEMORY;
  const sync = createMemorySync({
    machines: () => [...online],
    read: async (id, input) => {
      if (input.keys !== undefined) reads += 1;
      return {
        heads: keys.map((key) => ({ key, id: memoryStateId(stateOf(id, key)) })),
        copies: (input.keys ?? []).map((key) => ({ key, ...stateOf(id, key) })),
      };
    },
    write: async (id, copies) => {
      writes += 1;
      if (failing > 0) {
        failing -= 1;
        return null;
      }
      for (const { key, ...copy } of copies) {
        const facts = copy.facts.filter(
          ({ text }) => id !== laptop || (text ?? "").length <= longest,
        );
        held.get(id)!.set(key, joinMemories(stateOf(id, key), { ...copy, facts }));
      }
      return [];
    },
    load: () => kept,
    save: async (copies) => {
      kept = copies;
    },
    later: (run, ms) => waiting.push({ run, ms }),
    onError: (error) => {
      throw error;
    },
  });
  return {
    sync,
    online,
    fail: (times: number) => {
      failing = times;
    },
    waiting,
    kept: () => kept as Record<string, JocaMemorySyncCopy>,
    writes: () => writes,
    /** How many times a whole memory was asked for. */
    reads: () => reads,
    laptopTakes: (length: number) => {
      longest = length;
    },
    write: (id: EnvironmentId, key: string, minute: number, entries: ReadonlyArray<string>) =>
      held
        .get(id)!
        .set(
          key,
          writeMemory(stateOf(id, key), entries, { at: Date.UTC(2026, 11, 23, 10, minute), limit }),
        ),
    entries: (id: EnvironmentId, key: string) => viewMemory(stateOf(id, key), limit).entries,
  };
}

it("machines that meet with different memories end with the facts of both", async () => {
  const w = world(["global"]);
  w.write(desk, "global", 0, ["Mora no Porto", "Gosta de café"]);
  w.write(laptop, "global", 30, ["Tem um gato"]);
  await w.sync.run();
  for (const id of [desk, laptop]) {
    expect(w.entries(id, "global")).toEqual(["Mora no Porto", "Gosta de café", "Tem um gato"]);
  }
  const writes = w.writes();
  await w.sync.run();
  expect(w.writes()).toBe(writes);
});

it("machines that are never on together meet through the app", async () => {
  const w = world(["global", "assistant:bia"]);
  w.write(desk, "global", 0, ["Mora no Porto", "Gosta de café"]);
  w.write(desk, "assistant:bia", 0, ["Nota da Bia"]);
  w.online.delete(laptop);
  await w.sync.run();
  // What an assistant noted does not stay in the app.
  expect(Object.keys(w.kept())).toEqual(["global"]);
  w.online.delete(desk);
  w.online.add(laptop);
  await w.sync.run();
  w.write(laptop, "global", 5, ["Mora no Porto", "Tem um gato"]);
  await w.sync.run();
  w.online.delete(laptop);
  w.online.add(desk);
  await w.sync.run();
  expect(w.entries(desk, "global")).toEqual(["Mora no Porto", "Tem um gato"]);
});

it("machines that can't end equal are not asked for everything again until one changes", async () => {
  const w = world(["global"]);
  w.laptopTakes(20);
  w.write(desk, "global", 0, ["Mora no Porto", "Um facto comprido demais para o portátil"]);
  for (let volta = 0; volta < 3; volta += 1) await w.sync.run();
  const [reads, writes] = [w.reads(), w.writes()];
  for (let volta = 0; volta < 5; volta += 1) await w.sync.run();
  expect([w.reads(), w.writes()]).toEqual([reads, writes]);

  w.write(laptop, "global", 1, ["Mora no Porto", "Tem um gato"]);
  await w.sync.run();
  expect(w.entries(desk, "global")).toContain("Tem um gato");

  // One that connects anew is offered what it did not take.
  w.online.delete(laptop);
  await w.sync.run();
  w.online.add(laptop);
  const before = w.writes();
  await w.sync.run();
  expect(w.writes()).toBeGreaterThan(before);
});

it("a copy that did not arrive is sent again by itself, waiting longer each time", async () => {
  const w = world(["global"]);
  w.write(desk, "global", 0, ["Mora no Porto"]);
  w.fail(2);
  await w.sync.run();
  expect(w.writes()).toBe(1);
  w.waiting[0]!.run();
  await expect.poll(() => w.waiting.length).toBe(2);
  expect(w.waiting[1]!.ms).toBeGreaterThan(w.waiting[0]!.ms);
  w.waiting[1]!.run();
  await expect.poll(() => w.entries(laptop, "global")).toEqual(["Mora no Porto"]);
  expect(w.waiting).toHaveLength(2);
});

it("a password travels with the memory and leaves what the app keeps once deleted", async () => {
  const { sync, write, entries, kept } = world(["global"]);
  const secret = "A senha do wifi é Xp2026inventada";
  write(desk, "global", 0, ["Gosta de café", secret]);
  await sync.run();
  expect(entries(laptop, "global")).toContain(secret);
  write(desk, "global", 1, ["Gosta de café"]);
  await sync.run();
  expect(JSON.stringify(kept())).toContain("Gosta de café");
  expect(JSON.stringify(kept())).not.toContain("Xp2026");
});
