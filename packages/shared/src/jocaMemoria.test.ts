import type { JocaMemoryState } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";

import {
  destroyText,
  digest,
  dropLeftFact,
  EMPTY_MEMORY,
  forgetText,
  joinMemories,
  markPlain,
  plainTexts,
  viewMemory,
  writeMemory,
} from "./jocaMemoria.ts";

const LIMIT = 2200;
const at = (minute: number) => Date.UTC(2026, 11, 23, 10, minute);
const write = (
  state: JocaMemoryState,
  wanted: ReadonlyArray<string>,
  minute: number,
  edited: ReadonlyArray<{ from: string; to: string }> = [],
  limit = LIMIT,
) => writeMemory(state, wanted, { at: at(minute), limit, edited });
const held = (state: JocaMemoryState, limit = LIMIT) => [...viewMemory(state, limit).entries];
const joinAll = (states: ReadonlyArray<JocaMemoryState>) => states.reduce(joinMemories);

it("machines that join for the first time keep the facts of both, without repeats", () => {
  const mac = write(EMPTY_MEMORY, ["Gosta de café", "Vive no Porto"], 0);
  const windows = write(EMPTY_MEMORY, ["Vive no Porto", "Tem um gato"], 60);
  const joined = joinMemories(mac, windows);
  expect(held(joined).toSorted()).toEqual(["Gosta de café", "Tem um gato", "Vive no Porto"]);
  // Deleting it once deletes it on both.
  const without = write(joined, ["Gosta de café", "Tem um gato"], 61);
  expect(held(joinAll([mac, without, windows]))).not.toContain("Vive no Porto");
});

it("a machine whose clock is ahead does not win over a later change", () => {
  const common = write(EMPTY_MEMORY, ["Mora em Braga"], 0);
  const ahead = write(common, ["Mora em Gaia"], 525_600, [
    { from: "Mora em Braga", to: "Mora em Gaia" },
  ]);
  const later = write(joinMemories(common, ahead), ["Mora no Porto"], 5, [
    { from: "Mora em Gaia", to: "Mora no Porto" },
  ]);
  const joined = joinMemories(ahead, later);
  expect(held(joined)).toEqual(["Mora no Porto"]);
  expect(joined.aside).toEqual([]);
});

it("a fact changed on two machines at once keeps one text, and the other to recover", () => {
  const common = write(EMPTY_MEMORY, ["Gosta de café"], 0);
  const tea = write(common, ["Gosta de chá"], 1, [{ from: "Gosta de café", to: "Gosta de chá" }]);
  const juice = write(common, ["Gosta de sumo"], 2, [
    { from: "Gosta de café", to: "Gosta de sumo" },
  ]);
  const joined = joinMemories(tea, juice);
  expect(held(joined)).toEqual(["Gosta de sumo"]);
  expect(joined.aside.map(({ text }) => text)).toEqual(["Gosta de chá"]);
});

it("three machines end equal in any order, however often they meet", () => {
  const common = write(EMPTY_MEMORY, ["A", "B", "C"], 0);
  const machines = [
    write(common, ["A1", "C"], 3, [{ from: "A", to: "A1" }]),
    write(common, ["A2", "B", "C", "D"], 1, [{ from: "A", to: "A2" }]),
    write(write(common, ["A3", "B", "C"], 2, [{ from: "A", to: "A3" }]), ["A3", "B", "E"], 4),
  ] as const;
  const [x, y, z] = machines;
  const orders = [
    [x, y, z],
    [x, z, y],
    [y, x, z],
    [y, z, x],
    [z, x, y],
    [z, y, x],
    [x, y, x, z, y, z],
  ];
  const ends = orders.map((order) => {
    const { facts, aside } = joinAll(order);
    return { facts: facts.map(({ seen: _, ...fact }) => fact), aside };
  });
  for (const end of ends) expect(end).toEqual(ends[0]);
  expect(joinMemories(joinMemories(x, y), z).facts).toHaveLength(5);
  expect(held(joinAll([x, y, z])).toSorted()).toEqual(["A1", "D", "E"]);
  // Two groups that met apart end the same too.
  expect(held(joinMemories(joinMemories(x, y), joinMemories(y, z)))).toEqual(
    held(joinAll([x, y, z])),
  );
});

it("what does not fit waits, newest in first, until the person says", () => {
  const limit = 30;
  const old = write(EMPTY_MEMORY, ["velho ".repeat(3).trim()], 0, [], limit);
  const recent = write(EMPTY_MEMORY, ["novo ".repeat(4).trim()], 9, [], limit);
  const joined = joinMemories(old, recent);
  expect(held(joined, limit)).toEqual(["novo novo novo novo"]);
  const [left] = viewMemory(joined, limit).left;
  expect(left?.text).toBe("velho velho velho");
  // Writing something else does not let it in by itself.
  const written = write(joined, ["novo"], 10, [], limit);
  expect(held(written, limit)).toEqual(["novo"]);
  expect(viewMemory(written, limit).left).toHaveLength(1);
  expect(held(write(written, ["novo", "velho velho velho"], 11, [], limit), limit)).toHaveLength(2);
  const dropped = dropLeftFact(written, left!.id, at(12));
  expect(viewMemory(dropped, limit).left).toEqual([]);
  expect(dropped.aside.map(({ text }) => text)).toEqual(["velho velho velho"]);
});

it("a machine that was away brings nothing back, and what was left out stays until told", () => {
  const away = write(EMPTY_MEMORY, ["Morada antiga"], 0);
  let now = write(away, [], 1);
  for (let n = 0; n < 300; n += 1) {
    now = write(now, [`Facto ${n}`], 2 + n);
  }
  expect(held(joinMemories(away, now))).toEqual(["Facto 299"]);

  let one = write(EMPTY_MEMORY, ["Facto"], 0);
  let two = one;
  for (let n = 1; n <= 30; n += 1) {
    const from = held(one)[0]!;
    one = write(one, [`A ${n}`], 2 * n, [{ from, to: `A ${n}` }]);
    two = write(two, [`B ${n}`], 2 * n + 1, [{ from, to: `B ${n}` }]);
    one = two = joinMemories(one, two);
  }
  expect(one.aside).toHaveLength(30);
  const without = forgetText(one, "A 1", at(99));
  for (const joined of [joinMemories(without, two), joinMemories(two, without)]) {
    expect(joined.aside.filter(({ text }) => text !== "")).toHaveLength(29);
  }
});

it("deleting for good also takes back that a text is no password, until said again", () => {
  const texto = "O código do cofre é 4821";
  const marcado = markPlain(EMPTY_MEMORY, texto, at(5));
  // Destroyed here by a clock that is behind the one that marked it.
  const destruido = destroyText(marcado, texto, at(1));
  for (const state of [destruido, joinMemories(destruido, marcado)]) {
    expect(plainTexts(state).has(digest(texto))).toBe(false);
  }
  const outraVez = markPlain(destruido, texto, at(9));
  expect(plainTexts(outraVez).has(digest(texto))).toBe(true);
  expect(plainTexts(joinMemories(destruido, outraVez)).has(digest(texto))).toBe(true);
});
