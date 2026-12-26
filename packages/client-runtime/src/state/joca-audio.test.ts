import {
  EnvironmentId,
  type JocaAudioChanged,
  type JocaAudioDetails,
  type JocaAudioRecording,
  type JocaAudioTarget,
  ThreadId,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  type JocaAudioMachine,
  type JocaAudioPorts,
  JocaAudioQueue,
  jocaAudiosForgotten,
  type JocaAudioReply,
  type JocaAudioStorage,
} from "./joca-audio.ts";

const HERE = EnvironmentId.make("here");
const THERE = EnvironmentId.make("there");
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const thread = (environmentId: EnvironmentId, name: string): JocaAudioTarget => ({
  kind: "thread",
  environmentId,
  threadId: ThreadId.make(name),
});

const recording = (
  n: number,
  target: JocaAudioTarget,
  intent: "send" | "draft" = "send",
  byteLength = 4,
): JocaAudioRecording => ({
  jobId: uuid(n),
  target,
  sequence: n,
  source: "dictation",
  intent,
  assetRef: uuid(n),
  encoding: "pcm16",
  byteLength,
  options: {
    speechLanguage: "auto",
    speechTranslateToEnglish: false,
    speechCustomWords: [],
    speechRemoveFillerWords: false,
    speechSilenceFiltering: false,
  },
  cleanup: null,
});

/** The parts of a machine's queue a client can see. */
function fakeMachine() {
  const jobs = new Map<string, JocaAudioDetails>();
  let revision = 0;
  const put = (job: JocaAudioDetails) => {
    const next = { ...job, revision: ++revision };
    jobs.set(job.jobId, next);
    return next;
  };
  const machine: JocaAudioMachine = {
    enqueue: async (input) => {
      const found = jobs.get(input.jobId);
      const received = found?.receivedBytes ?? 0;
      if (found && (found.state !== "uploading" || input.offset < received))
        return { ok: true, value: found };
      const { jobId, target, source, sequence, intent, encoding, byteLength, written } = input;
      const receivedBytes = received + atob(input.data).length;
      return {
        ok: true,
        value: put({
          jobId,
          target,
          source,
          sequence,
          intent,
          encoding,
          byteLength,
          ...(written ? { written, hasWritten: true } : {}),
          revision: 0,
          receivedBytes,
          state: receivedBytes === byteLength ? "received" : "uploading",
        }),
      };
    },
    get: async (jobId) => ({ ok: true, value: jobs.get(jobId) ?? null }),
    read: async () => ({ ok: false, reason: "missing" }),
    action: async (input): Promise<JocaAudioReply<JocaAudioChanged>> => {
      const job = jobs.get(input.jobId);
      if (!job) return { ok: false, reason: "missing" };
      if (job.revision !== input.expectedRevision) return { ok: false, reason: "conflict" };
      if (input.action === "claim")
        return { ok: true, value: put({ ...job, delivering: true, claimed: true }) };
      if (input.action === "release")
        return { ok: true, value: put({ ...job, delivering: false, claimed: false }) };
      if (input.action === "remind") return { ok: true, value: put({ ...job, reminded: true }) };
      const { receiptId } = input;
      if (input.action === "cancel")
        return {
          ok: true,
          value: put({ ...job, state: "cancelled", ...(receiptId ? { receiptId } : {}) }),
        };
      if (input.action === "draft" && !receiptId)
        return { ok: true, value: put({ ...job, state: "draft", intent: "draft" }) };
      if (input.action === "keep" && receiptId)
        return {
          ok: true,
          value: put({ ...job, state: "failed", hasWritten: false, receiptId }),
        };
      if (input.receiptId)
        return {
          ok: true,
          value: put({ ...job, state: "delivered", receiptId: input.receiptId }),
        };
      return { ok: false, reason: "invalid" };
    },
  };
  return {
    machine,
    jobs,
    put,
    unfinished: () =>
      [...jobs.values()].filter(({ state }) => state !== "delivered" && state !== "cancelled"),
  };
}

function device() {
  const files = new Map<string, { entry: string; audio?: Uint8Array }>();
  const storage: JocaAudioStorage = {
    load: async () => [...files.values()].map(({ entry }) => entry),
    save: async (jobId, entry, audio = files.get(jobId)?.audio) => {
      files.set(jobId, { entry, ...(audio ? { audio } : {}) });
    },
    readAudio: async (jobId) => files.get(jobId)?.audio ?? null,
    remove: async (jobId) => void files.delete(jobId),
  };
  const drafts: Array<string> = [];
  const posted: Array<string> = [];
  const clock = { now: 0 };
  const connected = new Map<EnvironmentId, JocaAudioMachine>();
  let ids = 0;
  /** A new queue over the same storage is the app opening again. */
  const open = (overrides: Partial<JocaAudioPorts> = {}) =>
    new JocaAudioQueue({
      storage,
      machine: (id) => connected.get(id) ?? null,
      pickMachine: () => [...connected.keys()][0] ?? null,
      own: async () => true,
      otherMachine: (than) => [...connected.keys()].find((id) => id !== than) ?? null,
      insertDraft: async (_target, text) => void drafts.push(text),
      draftHas: async (_target, text) => drafts.includes(text),
      canPost: () => true,
      post: async (_target, { jobId }) => {
        posted.push(jobId);
        return { ok: true, value: { status: "sent" } };
      },
      newId: () => `receipt-${++ids}`,
      now: () => clock.now,
      report: (message, error) => {
        throw new Error(message, { cause: error });
      },
      ...overrides,
    });
  return { files, drafts, posted, clock, connected, open };
}

const audio = (byteLength = 4) => new Uint8Array(byteLength).fill(7);

describe("JocaAudioQueue", () => {
  it("keeps a recording made offline and sends it when a machine appears, after a restart too", async () => {
    const phone = device();
    const { machine, jobs, unfinished, put } = fakeMachine();
    const before = phone.open();
    await before.add({
      recording: recording(1, thread(HERE, "a")),
      audio: audio(),
      machineId: null,
    });
    await before.wake();
    expect(before.getSnapshot()).toMatchObject([{ status: "unsent", sent: false }]);

    phone.connected.set(HERE, machine);
    const after = phone.open();
    await after.check();
    expect(jobs.get(uuid(1))?.state).toBe("received");
    // Received is not delivered: this copy stays until the text is in the chat.
    expect(phone.files.get(uuid(1))?.audio).toEqual(audio());
    after.machineChanged(HERE, unfinished());
    expect(after.getSnapshot()).toMatchObject([{ status: "waiting", sent: true }]);

    put({ ...jobs.get(uuid(1))!, state: "delivered" });
    after.machineChanged(HERE, unfinished());
    await after.wake();
    expect(phone.files.size).toBe(0);
    expect(after.getSnapshot()).toEqual([]);
  });

  it("holds a chat's later recordings until the earlier one is on the machine", async () => {
    const phone = device();
    const { machine, jobs } = fakeMachine();
    phone.connected.set(HERE, {
      ...machine,
      enqueue: async (input) =>
        input.jobId === uuid(1) ? { ok: false, reason: "offline" } : machine.enqueue(input),
    });
    const queue = phone.open();
    for (const [n, name] of [
      [1, "a"],
      [2, "a"],
      [3, "b"],
    ] as const)
      await queue.add({
        recording: recording(n, thread(HERE, name)),
        audio: audio(),
        machineId: HERE,
      });
    await queue.wake();
    expect([...jobs.keys()]).toEqual([uuid(3)]);
  });

  it("goes on from the byte the machine already has", async () => {
    const phone = device();
    const { machine, jobs } = fakeMachine();
    const size = 500_000;
    let calls = 0;
    phone.connected.set(HERE, {
      ...machine,
      enqueue: async (input) =>
        ++calls === 2 ? { ok: false, reason: "offline" } : machine.enqueue(input),
    });
    await phone.open().add({
      recording: recording(1, thread(HERE, "a"), "send", size),
      audio: audio(size),
      machineId: HERE,
    });
    const again = phone.open();
    await again.check();
    await again.check();
    expect(jobs.get(uuid(1))).toMatchObject({ state: "received", receivedBytes: size });
  });

  it("puts a draft in the composer once, even when the app closes before the machine answers", async () => {
    const phone = device();
    const { machine, jobs, put, unfinished } = fakeMachine();
    phone.connected.set(HERE, {
      ...machine,
      action: async (input) => {
        await machine.action(input);
        return new Promise(() => {});
      },
    });
    const queue = phone.open();
    await queue.add({
      recording: recording(1, thread(HERE, "a"), "draft"),
      audio: audio(),
      machineId: HERE,
    });
    await queue.wake();
    put({ ...jobs.get(uuid(1))!, state: "draft", original: "said", cleaned: "Said." });
    queue.machineChanged(HERE, unfinished());
    await expect.poll(() => jobs.get(uuid(1))?.state).toBe("delivered");
    expect(phone.drafts).toEqual([]);

    const reopened = phone.open();
    reopened.machineChanged(HERE, unfinished());
    await reopened.check();
    await reopened.check();
    expect(phone.drafts).toEqual(["Said."]);
    expect(phone.files.size).toBe(0);
  });

  it("posts to another machine's chat in order, and leaves this machine's to itself", async () => {
    const desktop = device();
    const { machine, put, unfinished, jobs } = fakeMachine();
    desktop.connected.set(HERE, machine);
    const ready = (n: number, target: JocaAudioTarget, state: "ready" | "transcribing") =>
      put({
        ...recording(n, target),
        revision: 0,
        receivedBytes: 4,
        state,
        original: "text",
      });
    ready(1, thread(THERE, "a"), "transcribing");
    ready(2, thread(THERE, "a"), "ready");
    ready(3, thread(THERE, "b"), "ready");
    ready(4, thread(HERE, "c"), "ready");
    const queue = desktop.open();
    queue.machineChanged(HERE, unfinished());
    await queue.wake();
    expect(desktop.posted).toEqual([uuid(3)]);

    put({ ...jobs.get(uuid(1))!, state: "ready" });
    queue.machineChanged(HERE, unfinished());
    await queue.wake();
    queue.machineChanged(HERE, unfinished());
    await queue.wake();
    expect(desktop.posted.slice(1)).toEqual([uuid(1), uuid(2)]);
  });

  const add = (queue: JocaAudioQueue, n: number, machineId: EnvironmentId | null = null) =>
    queue.add({ recording: recording(n, thread(THERE, "a")), audio: audio(), machineId });

  it("tries again by itself when no answer comes, waiting longer each time", async () => {
    const desktop = device();
    const { machine, put, unfinished, jobs } = fakeMachine();
    desktop.connected.set(HERE, machine);
    put({
      ...recording(1, thread(THERE, "a")),
      revision: 0,
      receivedBytes: 4,
      state: "ready",
      original: "text",
    });
    const times: Array<number> = [];
    const queue = desktop.open({
      post: async () => {
        times.push(desktop.clock.now);
        return times.length < 4
          ? { ok: false, reason: "offline" }
          : { ok: true, value: { status: "sent" } };
      },
    });
    for (; desktop.clock.now <= 120_000; desktop.clock.now += 5_000) {
      queue.machineChanged(HERE, unfinished());
      await queue.wake();
    }
    expect(times).toEqual([0, 15_000, 45_000, 105_000]);
    expect(jobs.get(uuid(1))?.state).toBe("delivered");
  });

  it("offers a way on when its machine does not come back, and keeps its id elsewhere", async () => {
    const phone = device();
    const lost = fakeMachine();
    phone.connected.set(HERE, lost.machine);
    const queue = phone.open();
    await add(queue, 1);
    await queue.wake();
    expect(lost.jobs.get(uuid(1))?.state).toBe("received");

    const other = fakeMachine();
    phone.connected.delete(HERE);
    phone.connected.set(THERE, other.machine);
    queue.machineChanged(HERE, null);
    expect(queue.getSnapshot()).toMatchObject([
      { status: "away", choices: ["skip", "elsewhere", "cancel"] },
    ]);
    expect(await queue.choose(uuid(1), "elsewhere")).toBe(true);
    await queue.wake();
    expect(other.jobs.get(uuid(1))?.state).toBe("received");

    // The first machine lets go of it as soon as it is back.
    phone.connected.set(HERE, lost.machine);
    await queue.wake();
    expect(lost.jobs.get(uuid(1))?.state).toBe("cancelled");
  });

  it("keeps a chat on the machine that still has its earlier audios", async () => {
    const phone = device();
    const [first, second] = [fakeMachine(), fakeMachine()];
    phone.connected.set(HERE, first.machine);
    phone.connected.set(THERE, second.machine);
    let best = HERE;
    const queue = phone.open({ pickMachine: () => best });
    await add(queue, 1);
    await queue.wake();
    best = THERE;
    await add(queue, 2);
    await queue.wake();
    expect([...first.jobs.keys()]).toEqual([uuid(1), uuid(2)]);
    expect(second.jobs.size).toBe(0);
  });

  it("does not let a machine that hangs hold the recordings of another", async () => {
    const phone = device();
    const { machine, jobs } = fakeMachine();
    phone.connected.set(HERE, { ...machine, enqueue: () => new Promise(() => {}) });
    phone.connected.set(THERE, machine);
    const queue = phone.open();
    await add(queue, 1, HERE);
    await queue.add({
      recording: recording(2, thread(THERE, "b")),
      audio: audio(),
      machineId: THERE,
    });
    await expect.poll(() => jobs.get(uuid(2))?.state).toBe("received");
  });

  it("says when this device could not store a recording, and refuses an empty one", async () => {
    const reports: Array<string> = [];
    const queue = device().open({
      storage: {
        load: async () => [],
        save: async () => Promise.reject(new Error("full")),
        readAudio: async () => null,
        remove: async () => {},
      },
      report: (message) => void reports.push(message),
    });
    await add(queue, 1);
    expect(queue.getSnapshot()).toMatchObject([{ unsaved: true }]);
    await expect(
      queue.add({
        recording: recording(2, thread(HERE, "a"), "send", 0),
        audio: audio(0),
        machineId: null,
      }),
    ).rejects.toThrow("empty");
    expect(queue.getSnapshot()).toHaveLength(1);
  });

  it("holds back a recording's other copies until the machine has one it could not store", async () => {
    const { machine } = fakeMachine();
    const phone = device();
    const queue = phone.open({
      storage: {
        load: async () => [],
        save: async () => Promise.reject(new Error("full")),
        readAudio: async () => null,
        remove: async () => {},
      },
      report: () => {},
    });
    const unsaved = await queue.add({
      recording: recording(1, thread(HERE, "a")),
      audio: audio(),
      machineId: null,
    });
    let safe = false;
    void unsaved!.safe.then(() => (safe = true));
    await queue.wake();
    expect(safe).toBe(false);
    phone.connected.set(HERE, machine);
    await queue.wake();
    expect(safe).toBe(true);
    // Stored: nothing else needs to be kept.
    expect(
      await device()
        .open()
        .add({
          recording: recording(2, thread(HERE, "a")),
          audio: audio(),
          machineId: null,
        }),
    ).toBeUndefined();
  });

  it("does not give a text back once it is on its way to the composer", async () => {
    const phone = device();
    const { machine, jobs, put, unfinished } = fakeMachine();
    const placed = Promise.withResolvers<void>();
    phone.connected.set(HERE, machine);
    const queue = phone.open({
      insertDraft: (_target, text) => {
        phone.drafts.push(text);
        return placed.promise;
      },
    });
    await queue.add({
      recording: recording(1, thread(HERE, "a"), "draft"),
      audio: audio(),
      machineId: HERE,
    });
    await queue.wake();
    put({ ...jobs.get(uuid(1))!, state: "draft", original: "said" });
    queue.machineChanged(HERE, unfinished());
    await expect.poll(() => phone.drafts).toEqual(["said"]);
    queue.machineChanged(HERE, unfinished());
    expect(await queue.choose(uuid(1), "cancel")).toBe(false);
    placed.resolve();
    await expect.poll(() => phone.files.size).toBe(0);
    expect(phone.drafts).toEqual(["said"]);
  });

  it("does not put a text in the draft twice when the app closes right after", async () => {
    const phone = device();
    const { machine, jobs, put, unfinished } = fakeMachine();
    phone.connected.set(HERE, machine);
    const queue = phone.open({
      insertDraft: (_target, text) => {
        phone.drafts.push(text);
        return new Promise(() => {});
      },
    });
    await queue.add({
      recording: recording(1, thread(HERE, "a"), "draft"),
      audio: audio(),
      machineId: HERE,
    });
    await queue.wake();
    put({ ...jobs.get(uuid(1))!, state: "draft", original: "said" });
    queue.machineChanged(HERE, unfinished());
    await expect.poll(() => phone.drafts).toEqual(["said"]);

    const reopened = phone.open();
    reopened.machineChanged(HERE, unfinished());
    await reopened.check();
    expect(phone.drafts).toEqual(["said"]);
    expect(phone.files.size).toBe(0);
  });

  describe.each(["this device", "another device"])("typed text, seen from %s", (from) => {
    it.each([
      ["nobody spoke", "no-speech", null, true],
      ["the transcription failed", "transcription", "draft", true],
      ["the person cancels", undefined, "cancel", false],
    ] as const)("goes back to its own chat once when %s", async (_, errorCode, choice, aside) => {
      const { machine, jobs, put, unfinished } = fakeMachine();
      const maker = device();
      const looker = from === "this device" ? maker : device();
      const placed: Array<unknown> = [];
      const kept: Array<string> = [];
      const open = (which: typeof maker) => {
        which.connected.set(HERE, {
          ...machine,
          read: async () => ({ ok: true, value: { data: btoa("\x07".repeat(4)), next: null } }),
        });
        return which.open({
          insertDraft: async (target, text) => void placed.push([target, text]),
          keepAside: async ({ jobId }) => (kept.push(jobId), true),
        });
      };
      const queue = open(maker);
      await queue.add({
        recording: {
          ...recording(1, thread(HERE, "a")),
          written: { before: "typed first", after: "" },
        },
        audio: audio(),
        machineId: HERE,
      });
      await queue.wake();
      if (errorCode) put({ ...jobs.get(uuid(1))!, state: "failed", errorCode });
      const seen = looker === maker ? queue : open(looker);
      seen.machineChanged(HERE, unfinished());
      if (choice) expect(await seen.choose(uuid(1), choice)).toBe(true);
      for (const again of [seen, open(looker), open(maker)])
        for (let look = 0; look < 2; look++) {
          again.machineChanged(HERE, unfinished());
          await again.check();
        }
      expect(placed).toEqual([[thread(HERE, "a"), "typed first"]]);
      expect(kept).toEqual(aside ? [uuid(1)] : []);
      expect(unfinished()).toEqual([]);
      expect(maker.files.size + looker.files.size).toBe(0);
    });
  });

  it("drops a deleted chat's audios here and on the machine", async () => {
    const phone = device();
    const { machine, jobs, unfinished } = fakeMachine();
    phone.connected.set(HERE, machine);
    const queue = phone.open();
    await add(queue, 1);
    await queue.wake();
    queue.machineChanged(HERE, unfinished());
    phone.connected.delete(HERE);
    queue.machineChanged(HERE, null);
    await add(queue, 2);

    await queue.chatDeleted(THERE, "a");
    phone.connected.set(HERE, machine);
    queue.machineChanged(HERE, unfinished());
    await queue.wake();
    expect(queue.getSnapshot()).toEqual([]);
    expect([...jobs.values()].map(({ state }) => state)).toEqual(["cancelled"]);
    expect(phone.files.size).toBe(0);
  });

  it("reminds once of an audio forgotten for a month, and keeps it", async () => {
    const phone = device();
    const queue = phone.open();
    await add(queue, 1);
    expect(jocaAudiosForgotten(queue.getSnapshot())).toBeNull();
    phone.clock.now = 31 * 24 * 60 * 60_000;
    await queue.wake();
    expect(jocaAudiosForgotten(queue.getSnapshot())?.jobIds).toEqual([uuid(1)]);
    await queue.reminded(uuid(1));
    const reopened = phone.open();
    await reopened.check();
    expect(jocaAudiosForgotten(reopened.getSnapshot())).toBeNull();
    expect(reopened.getSnapshot()).toHaveLength(1);
  });
});
