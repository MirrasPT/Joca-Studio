import { EnvironmentId, type JocaPersonEntries, jocaPersonValue } from "@t3tools/contracts";
import {
  joinJocaPersonEntries,
  joinJocaPersonEntry,
  nextJocaPersonEntry,
} from "@t3tools/shared/jocaPessoa";
import { describe, expect, it } from "vite-plus/test";

import { createPersonSync, type PersonConflict, planPersonSync } from "./jocaPessoa.ts";

const desk = EnvironmentId.make("desk");
const laptop = EnvironmentId.make("laptop");
const entry = (value: unknown, revision: number, minute = "00") => ({
  value: value === null ? null : JSON.stringify(value),
  revision,
  updatedAt: `2026-12-22T10:${minute}:00.000Z`,
});
const now = "2026-12-22T11:00:00.000Z";

const muted = (held: JocaPersonEntries | undefined, projects: string[], at: string) => ({
  ...held,
  jocaMutedProjects: nextJocaPersonEntry(
    "jocaMutedProjects",
    held?.jocaMutedProjects,
    projects,
    at,
  ),
});

/** Machines and one app in memory; `offline` machines answer nothing. */
function world(start: Record<string, unknown>) {
  const held = new Map<EnvironmentId, JocaPersonEntries>();
  const offline = new Set<EnvironmentId>();
  const refusing = new Set<string>();
  const answers = new Map<EnvironmentId, "failed" | "outdated" | "denied">();
  const waiting: Array<{ readonly ms: number; readonly work: () => void }> = [];
  const conflicts: Array<PersonConflict> = [];
  let local = { ...start };
  let known: JocaPersonEntries = {};
  let pushes = 0;
  let beforeAdopt: (() => Promise<void>) | undefined;
  const sync = createPersonSync({
    local: async () => local,
    adopt: async (values) => {
      await beforeAdopt?.();
      local = { ...local, ...values };
    },
    machines: () => new Map([...held].filter(([id]) => !offline.has(id))),
    push: async (id, entries) => {
      pushes += 1;
      const answer = answers.get(id);
      if (answer !== undefined) return answer;
      const mine = { ...held.get(id) };
      for (const [key, value] of Object.entries(entries)) {
        if (!refusing.has(key)) mine[key] = joinJocaPersonEntry(key, mine[key], value);
      }
      held.set(id, mine);
      return { entries: mine, refused: [...refusing] };
    },
    load: () => known,
    save: async (entries) => {
      known = entries;
    },
    onConflicts: (found) => conflicts.push(...found),
    onError: (error) => {
      throw error;
    },
    after: (ms, work) => {
      const one = { ms, work };
      waiting.push(one);
      return () => {
        waiting.splice(waiting.indexOf(one), 1);
      };
    },
  });
  return {
    sync,
    held,
    offline,
    refusing,
    answers,
    waiting,
    conflicts,
    set: (values: Record<string, unknown>) => {
      local = { ...local, ...values };
    },
    local: () => local,
    pushes: () => pushes,
    beforeAdopt: (work: () => Promise<void>) => {
      beforeAdopt = work;
    },
    known: () => known,
    on: (id: EnvironmentId, key: string) => jocaPersonValue(held.get(id) ?? {}, key),
  };
}

/** Windows of one app: the settings file and the known copy are shared, what each shows is not. */
function windows(...follows: ReadonlyArray<boolean>) {
  const start = { chatWidth: "comfortable", wordWrap: true };
  let file: Record<string, unknown> = start;
  let known: JocaPersonEntries = {};
  let held: JocaPersonEntries = {};
  const wrote = { file: 0, known: 0, machine: 0 };
  const tell = () => {
    for (const { sync } of all) void sync.run();
  };
  const save = (values: Readonly<Record<string, unknown>>) => {
    file = { ...file, ...values };
    wrote.file += 1;
    tell();
  };
  const all = follows.map((second) => ({
    sync: createPersonSync({
      follows: second,
      local: async () => file,
      adopt: async (values) => save(values),
      machines: () => new Map([[desk, held]]),
      push: async (_, entries) => {
        wrote.machine += 1;
        held = joinJocaPersonEntries([held, entries]);
        tell();
        return { entries: held, refused: [] };
      },
      load: () => known,
      save: async (entries) => {
        known = entries;
        wrote.known += 1;
        tell();
      },
      onConflicts: (found) => {
        throw new Error(JSON.stringify(found));
      },
      onError: (error) => {
        throw error;
      },
      after: () => () => undefined,
    }),
  }));
  return {
    all,
    save,
    wrote,
    file: () => file,
    onMachine: (key: string) => jocaPersonValue(held, key),
    /** A choice made on another machine reaches this one's server. */
    receive: (entries: JocaPersonEntries) => {
      held = { ...held, ...entries };
      tell();
    },
    /** Lets the windows answer each other. A pair that never agrees would still be writing. */
    settle: async () => {
      for (let round = 0; round < 40; round += 1) {
        await Promise.all(all.map(({ sync }) => sync.run()));
      }
    },
  };
}

describe("two windows of the same app", () => {
  it("send a choice made in the second one even with the main one closed", async () => {
    const app = windows(true);
    await app.all[0]!.sync.change({ jocaTranslatorMode: "off" });
    expect(app.wrote.machine).toBe(1);
  });

  it("write each change once when the second one only follows", async () => {
    const app = windows(false, true);
    await app.settle();
    // An ordinary setting reaches the file the same way from either window.
    for (const chatWidth of ["full", "wide", "full"]) {
      const before = { ...app.wrote };
      app.save({ chatWidth });
      await app.settle();
      expect(app.wrote).toEqual({
        file: before.file + 1,
        known: before.known + 1,
        machine: before.machine + 1,
      });
      expect(app.onMachine("chatWidth")).toBe(chatWidth);
    }
  });

  it("keep what the person picks in the second one, and the main one sends it", async () => {
    const app = windows(false, true);
    await app.settle();
    await app.all[1]!.sync.change({ chatWidth: "full", jocaTranslatorMode: "off" });
    await app.settle();
    expect(app.file().chatWidth).toBe("full");
    expect([app.onMachine("chatWidth"), app.onMachine("jocaTranslatorMode")]).toEqual([
      "full",
      "off",
    ]);
    expect(app.wrote.file).toBe(1);
    // The main window may see the setting before the note about it.
    expect(app.wrote.machine).toBeLessThanOrEqual(2);
    for (const { sync } of app.all) expect(sync.settings().jocaTranslatorMode).toBe("off");
  });

  it("stop after a change when both send, as two browser tabs do", async () => {
    const app = windows(false, false);
    await app.settle();
    app.save({ chatWidth: "full" });
    await app.settle();
    const quiet = { ...app.wrote };
    await app.settle();
    expect(app.wrote).toEqual(quiet);
    expect(app.wrote.file).toBe(1);
    expect(app.wrote.machine).toBeLessThanOrEqual(2);

    app.receive({ chatWidth: entry("wide", 9) });
    await app.settle();
    expect([app.file().chatWidth, app.onMachine("chatWidth")]).toEqual(["wide", "wide"]);
    const after = { ...app.wrote };
    await app.settle();
    expect(app.wrote).toEqual(after);
  });
});

describe("the person's choices", () => {
  it("are not written down as known before the device takes them", async () => {
    const app = world({ chatWidth: "comfortable", wordWrap: true });
    app.held.set(desk, {});
    await app.sync.run();
    app.held.set(desk, { chatWidth: entry("wide", 1) });
    let known: unknown;
    app.beforeAdopt(async () => {
      known ??= jocaPersonValue(app.known(), "chatWidth");
    });
    // The change and what came from the other machine meet in the same turn.
    await app.sync.change({ jocaTranslatorMode: "off" });
    expect(known).toBe("comfortable");
    expect([app.local().chatWidth, app.on(desk, "chatWidth")]).toEqual(["wide", "wide"]);
  });

  it("say which variant gave way to another machine's word, once", async () => {
    const word = (term: string, ...aliases: string[]) => ({ term, aliases });
    const app = world({ speechCustomWords: [word("Mariano", "Mariana", "Marian")] });
    app.held.set(desk, {});
    await app.sync.run();
    app.offline.add(desk);
    app.held.set(desk, {
      speechCustomWords: nextJocaPersonEntry(
        "speechCustomWords",
        undefined,
        [word("Mariana")],
        "2027-01-01T10:00:00.000Z",
      ),
    });
    app.offline.delete(desk);
    await app.sync.run();
    await app.sync.run();
    expect(app.on(desk, "speechCustomWords")).toEqual(
      expect.arrayContaining([word("Mariano", "Marian"), word("Mariana")]),
    );
    expect(app.conflicts).toEqual([
      { key: "speechCustomWords", variants: [{ variant: "Mariana", word: "Mariano" }] },
    ]);
  });

  it("join two large dictionaries whole", async () => {
    const words = (prefix: string, count: number) =>
      Array.from({ length: count }, (_, index) => ({ term: `${prefix}${index}`, aliases: [] }));
    const held = (value: unknown, from?: JocaPersonEntries[string]) => ({
      speechCustomWords: nextJocaPersonEntry(
        "speechCustomWords",
        from,
        value,
        "2027-01-01T10:00:00.000Z",
      ),
    });
    const terms = (value: unknown) =>
      (value as ReadonlyArray<{ readonly term: string }>).map(({ term }) => term).toSorted();

    const first = world({ speechCustomWords: words("a", 60) });
    first.held.set(desk, held(words("b", 60)));
    await first.sync.run();
    const both = terms([...words("a", 60), ...words("b", 60)]);
    expect(terms(first.local().speechCustomWords)).toEqual(both);
    expect(terms(first.on(desk, "speechCustomWords"))).toEqual(both);

    // The same 95 on both sides, and each adds ten with no connection between them.
    const shared = words("s", 95);
    const later = world({ speechCustomWords: shared });
    later.held.set(desk, {});
    await later.sync.run();
    later.held.set(
      desk,
      held([...shared, ...words("b", 10)], later.held.get(desk)!.speechCustomWords),
    );
    later.set({ speechCustomWords: [...shared, ...words("a", 10)] });
    await later.sync.run();
    const all = terms([...shared, ...words("a", 10), ...words("b", 10)]);
    expect(terms(later.local().speechCustomWords)).toEqual(all);
    expect(terms(later.on(desk, "speechCustomWords"))).toEqual(all);
    expect([first.conflicts, later.conflicts]).toEqual([[], []]);
  });

  it("start from the machine that has them and reach every other one", async () => {
    const app = world({ chatWidth: "comfortable", wordWrap: true });
    app.held.set(desk, { chatWidth: entry("wide", 2) }).set(laptop, {});
    await app.sync.run();
    expect(app.local().chatWidth).toBe("wide");
    expect(app.on(laptop, "chatWidth")).toBe("wide");
    expect(app.conflicts).toEqual([]);

    app.set({ wordWrap: false });
    await app.sync.run();
    expect([app.on(desk, "wordWrap"), app.on(laptop, "wordWrap")]).toEqual([false, false]);
    const sent = app.pushes();
    await app.sync.run();
    expect(app.pushes()).toBe(sent);
  });

  it("wait for a machine that is off", async () => {
    const app = world({ chatWidth: "comfortable" });
    app.held.set(desk, {});
    app.offline.add(desk);
    app.set({ chatWidth: "full" });
    await app.sync.run();
    expect(app.on(desk, "chatWidth")).toBe("comfortable");
    app.offline.delete(desk);
    await app.sync.run();
    expect(app.on(desk, "chatWidth")).toBe("full");
  });

  it("do not bring an old value back after going to the start", async () => {
    const app = world({ chatWidth: "comfortable" });
    app.held
      .set(desk, { chatWidth: entry("wide", 1) })
      .set(laptop, { chatWidth: entry("wide", 1) });
    app.offline.add(laptop);
    await app.sync.run();
    app.set({ chatWidth: "comfortable" });
    await app.sync.run();
    app.offline.delete(laptop);
    await app.sync.run();
    expect(app.local().chatWidth).toBe("comfortable");
    expect(app.on(laptop, "chatWidth")).toBe("comfortable");
  });

  it("do not ask a machine again for what it refused", async () => {
    const app = world({ chatWidth: "wide" });
    app.held.set(desk, {});
    app.refusing.add("chatWidth");
    await app.sync.run();
    await app.sync.run();
    expect(app.pushes()).toBe(1);
  });

  it("join lists by element, so two machines apart lose neither", async () => {
    const app = world({});
    app.held.set(desk, {}).set(laptop, {});
    await app.sync.change({ jocaMutedProjects: ["one"] });
    app.held
      .set(desk, muted(app.held.get(desk), ["one", "two"], "2026-12-22T12:01:00.000Z"))
      .set(laptop, muted(app.held.get(laptop), ["three"], "2026-12-22T12:02:00.000Z"));
    await app.sync.run();
    for (const machine of [desk, laptop]) {
      expect((app.on(machine, "jocaMutedProjects") as string[]).toSorted()).toEqual([
        "three",
        "two",
      ]);
    }
    expect(app.conflicts).toEqual([]);
  });

  it("stay on the other once the person picks it", async () => {
    const app = world({ chatWidth: "full" });
    app.held.set(desk, { chatWidth: entry("wide", 3) });
    await app.sync.run();
    expect(app.conflicts).toEqual([{ key: "chatWidth", kept: "wide", lost: "full" }]);
    await app.sync.change({ chatWidth: "full" });
    await app.sync.run();
    expect([app.local().chatWidth, app.on(desk, "chatWidth")]).toEqual(["full", "full"]);
    expect(app.conflicts).toHaveLength(1);
  });

  it("try again by themselves after a passing failure, waiting longer each time", async () => {
    const app = world({ chatWidth: "wide" });
    app.held.set(desk, {});
    app.answers.set(desk, "failed");
    await app.sync.run();
    expect(app.sync.status().pending).toEqual([
      { environmentId: desk, reason: "retrying", keys: ["chatWidth"] },
    ]);
    const first = app.waiting.shift()!;
    first.work();
    await app.sync.run();
    const second = app.waiting.shift()!;
    expect(second.ms).toBeGreaterThan(first.ms);
    app.answers.clear();
    second.work();
    await app.sync.run();
    expect(app.on(desk, "chatWidth")).toBe("wide");
    expect(app.sync.status().pending).toEqual([]);
  });

  it("leave a machine that is too old in peace, and say so", async () => {
    const app = world({ chatWidth: "wide" });
    app.held.set(desk, {}).set(laptop, {});
    app.answers.set(desk, "outdated");
    await app.sync.run();
    await app.sync.run();
    expect(app.pushes()).toBe(2);
    expect(app.waiting).toEqual([]);
    expect(app.sync.status().pending).toEqual([
      { environmentId: desk, reason: "outdated", keys: ["chatWidth"] },
    ]);
  });

  it("are not held back by one that cannot be sent", async () => {
    const app = world({ chatWidth: "wide", fontFamilySans: "x".repeat(400_000) });
    app.held.set(desk, {});
    await app.sync.run();
    expect(app.on(desk, "chatWidth")).toBe("wide");
    expect(app.sync.status().unsendable).toEqual(["fontFamilySans"]);
  });

  it("fit the largest dictionary the editor lets a person write", async () => {
    const words = Array.from({ length: 1_000 }, (_, term) => ({
      term: `${term}`.padEnd(50, "é"),
      aliases: Array.from({ length: 8 }, (__, alias) => `${term}-${alias}`.padEnd(50, "é")),
    }));
    const app = world({ speechCustomWords: words });
    app.held.set(desk, {});
    await app.sync.run();
    expect(app.on(desk, "speechCustomWords")).toEqual(words);
  });

  it("that live only with the person change and tell who is reading", async () => {
    const app = world({});
    app.held.set(desk, {});
    let told = 0;
    app.sync.subscribe(() => {
      told += 1;
    });
    await app.sync.change({ jocaTranslatorMode: "off" });
    expect(app.sync.settings().jocaTranslatorMode).toBe("off");
    expect(app.on(desk, "jocaTranslatorMode")).toBe("off");
    expect(told).toBe(1);
  });
});

describe("planPersonSync", () => {
  it("shows a choice made in two places and keeps the newest", () => {
    const known = { chatWidth: entry("comfortable", 1) };
    const plan = planPersonSync({
      known,
      local: { chatWidth: "full" },
      machines: new Map([[desk, { chatWidth: entry("wide", 2) }]]),
      now,
    });
    expect(plan.conflicts).toEqual([{ key: "chatWidth", kept: "full", lost: "wide" }]);
    expect(jocaPersonValue(plan.entries, "chatWidth")).toBe("full");
    expect(plan.adopt).toEqual({});
  });

  it("shows what a device had when it first joins the others", () => {
    const plan = planPersonSync({
      known: {},
      local: { chatWidth: "full" },
      machines: new Map([[desk, { chatWidth: entry("wide", 1) }]]),
      now,
    });
    expect(plan.conflicts).toEqual([{ key: "chatWidth", kept: "wide", lost: "full" }]);
    expect(plan.adopt).toEqual({ chatWidth: "wide" });
    expect(plan.pushes.size).toBe(0);
  });

  it("leaves untouched settings out", () => {
    const plan = planPersonSync({
      known: {},
      local: { chatWidth: "comfortable" },
      machines: new Map([[desk, {}]]),
      now,
    });
    expect(plan).toEqual({
      entries: {},
      adopt: {},
      pushes: new Map(),
      conflicts: [],
      unsendable: [],
    });
  });
});

describe("a list written with stray spaces", () => {
  it("still joins with the one another machine changed meanwhile", () => {
    const key = "jocaTranslatorTerms";
    const here = nextJocaPersonEntry(key, undefined, [{ said: "bolinha ", term: "badge" }], now);
    const there = nextJocaPersonEntry(
      key,
      undefined,
      [{ said: "gaveta", term: "drawer", note: "extra" }],
      "2026-12-22T11:01:00.000Z",
    );
    const said = (
      jocaPersonValue({ [key]: joinJocaPersonEntry(key, here, there) }, key) as Array<{
        said: string;
      }>
    ).map((term) => term.said);
    expect(said.sort()).toEqual(["bolinha", "gaveta"]);
  });
});
