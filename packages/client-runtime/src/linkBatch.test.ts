import { EnvironmentId, PeerLinkError } from "@t3tools/contracts";
import * as Result from "effect/Result";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  type AutoLinkAttempt,
  autoLinkAttempt,
  autoLinkFailureIsNew,
  linkBackOffer,
  linkBatchCandidates,
  linkBatchSummary,
  nextAutoLink,
  runLinkBatch,
} from "./linkBatch.ts";
import type { LinkableMachine } from "./linkRequest.ts";

const machine = (name: string, overrides: Partial<LinkableMachine> = {}): LinkableMachine => ({
  environmentId: EnvironmentId.make(`environment-${name}`),
  label: name,
  machine: "server",
  connected: true,
  linked: false,
  saved: null,
  urls: [`https://${name}.example.ts.net`, `http://100.64.0.1:3773`],
  ...overrides,
});
const id = (name: string) => EnvironmentId.make(`environment-${name}`);

describe("linkBatchCandidates", () => {
  it("offers only machines the client can mint a code on and has an address for", () => {
    const machines = [
      machine("ready"),
      machine("linked", { linked: true, connected: false }),
      machine("offline", { connected: false }),
      machine("viewer"),
      machine("loopback", { urls: [] }),
    ];
    const writable = new Set([id("ready"), id("linked"), id("offline"), id("loopback")]);
    expect(
      linkBatchCandidates(machines, writable, "loaded").map(({ machine, blocked }) => [
        machine.label,
        blocked,
      ]),
    ).toEqual([
      ["ready", null],
      ["linked", "linked"],
      ["offline", "not_connected"],
      ["viewer", "no_access"],
      ["loopback", "no_address"],
    ]);
  });
});

describe("runLinkBatch", () => {
  it("links each machine with its own code, reports each failure, and retries only those", async () => {
    const machines = ["a", "b", "c", "d", "e"].map((name) => machine(name));
    const linked: Array<unknown> = [];
    const failures: Record<string, unknown> = {
      b: new PeerLinkError({
        reason: "pairing_rejected",
        message: "The peer refused the sign-in.",
      }),
      c: new PeerLinkError({ reason: "unreachable", message: "c did not answer." }),
      d: new PeerLinkError({
        reason: "unreachable",
        message: "d answered as another environment, Impostor.",
        answeredAs: "Impostor",
      }),
    };
    const seen: Array<string> = [];
    const outcomes = await runLinkBatch({
      machines,
      access: "auto",
      mint: async (environmentId) =>
        environmentId === id("e")
          ? Result.fail(new Error("no session"))
          : Result.succeed(`code-for-${environmentId}`),
      link: async (input) => {
        linked.push(input);
        const failure = failures[input.expectedLabel ?? ""];
        return failure === undefined ? Result.succeed(null) : Result.fail(failure);
      },
      refreshLinks: () => {},
      onOutcome: (environmentId) => seen.push(environmentId),
    });

    expect(linked[0]).toEqual({
      url: "https://a.example.ts.net",
      alternateUrls: ["http://100.64.0.1:3773"],
      expectedEnvironmentId: id("a"),
      expectedLabel: "a",
      pairingCode: `code-for-${id("a")}`,
      access: "auto",
    });
    // A machine with no code is never linked.
    expect(linked.length).toBe(4);
    expect(Object.fromEntries(outcomes)).toEqual({
      [id("a")]: { kind: "linked" },
      [id("b")]: {
        kind: "failed",
        failure: "code_refused",
        detail: "The peer refused the sign-in.",
      },
      [id("c")]: { kind: "failed", failure: "unreachable", detail: "c did not answer." },
      [id("d")]: {
        kind: "failed",
        failure: "wrong_environment",
        detail: "d answered as another environment, Impostor.",
      },
      [id("e")]: { kind: "failed", failure: "no_code", detail: null },
    });
    expect(seen.toSorted()).toEqual(machines.map((entry) => entry.environmentId));
    expect(linkBatchSummary(outcomes)).toEqual({
      linked: 1,
      failed: [id("b"), id("c"), id("d"), id("e")],
    });
  });

  it("never shows a failure that may carry the request and its pairing code", async () => {
    const outcomes = await runLinkBatch({
      machines: [machine("a")],
      access: "auto",
      mint: async () => Result.succeed("secret-code"),
      link: async (input) => Result.fail(new Error(`request failed: ${JSON.stringify(input)}`)),
      refreshLinks: () => {},
    });
    expect(outcomes.get(id("a"))).toEqual({ kind: "failed", failure: "other", detail: null });
  });
  // JOCA: PEER-AUTO
  it("gives up on a machine that does not answer in time, and marks automatic links", async () => {
    vi.useFakeTimers();
    const inputs: Array<unknown> = [];
    const running = runLinkBatch({
      machines: [machine("asleep"), machine("awake")],
      access: "full-access",
      automatic: true,
      timeoutMs: 30_000,
      mint: (environmentId) =>
        environmentId === id("asleep")
          ? new Promise(() => {})
          : Promise.resolve(Result.succeed("code")),
      link: async (input) => {
        inputs.push(input);
        return Result.succeed(null);
      },
      refreshLinks: () => {},
    });
    await vi.advanceTimersByTimeAsync(30_000);
    const outcomes = await running;
    vi.useRealTimers();
    expect(outcomes.get(id("asleep"))).toEqual({
      kind: "failed",
      failure: "timed_out",
      detail: null,
    });
    expect(outcomes.get(id("awake"))).toEqual({ kind: "linked" });
    expect(inputs).toMatchObject([{ expectedEnvironmentId: id("awake"), automatic: true }]);
  });

  // JOCA: PEER-AUTO
  it("renews an expired link on its own only with the access it had", async () => {
    const minted: Array<string> = [];
    const inputs: Array<unknown> = [];
    const run = (automatic: boolean) =>
      runLinkBatch({
        machines: [machine("expired", { expiredAccess: "approval-required" }), machine("new")],
        access: "full-access",
        automatic,
        mint: async (environmentId, access) => {
          minted.push(`${environmentId}:${access}`);
          return Result.succeed("code");
        },
        link: async (input) => {
          inputs.push(input);
          return Result.succeed(null);
        },
        refreshLinks: () => {},
      });
    await run(true);
    expect(minted.toSorted()).toEqual([
      `${id("expired")}:approval-required`,
      `${id("new")}:full-access`,
    ]);
    expect(inputs).toContainEqual(
      expect.objectContaining({
        expectedEnvironmentId: id("expired"),
        access: "approval-required",
      }),
    );
    // Picked by hand, the access the user chose stands.
    minted.length = 0;
    await run(false);
    expect(minted).toContain(`${id("expired")}:full-access`);
  });
});

// JOCA: PEER-AUTO
describe("nextAutoLink", () => {
  const candidates = (machines: ReadonlyArray<LinkableMachine>) =>
    linkBatchCandidates(machines, new Set(machines.map((entry) => entry.environmentId)), "loaded");
  const ids = (machines: ReadonlyArray<LinkableMachine>) =>
    machines.map((entry) => entry.environmentId);

  it("links only ready machines that accept it and were not forgotten by hand", () => {
    const machines = [
      machine("ready"),
      machine("linked", { linked: true }),
      machine("forgotten"),
      machine("auto-off"),
      machine("offline", { connected: false }),
    ];
    const plan = nextAutoLink({
      candidates: candidates(machines),
      declined: [id("forgotten")],
      accepting: new Set([id("ready"), id("linked"), id("forgotten"), id("offline")]),
      attempts: new Map(),
      now: 0,
    });
    expect(ids(plan.machines)).toEqual([id("ready")]);
  });

  const unreachable = {
    kind: "failed",
    failure: "unreachable",
    detail: "box did not answer.",
  } as const;

  it("does not try a failed machine again until its addresses or connection change", () => {
    const accepting = new Set([id("box")]);
    const failed = new Map([
      [id("box"), autoLinkAttempt(machine("box"), unreachable, undefined, 0)],
    ]);
    const same = nextAutoLink({
      candidates: candidates([machine("box")]),
      declined: [],
      accepting,
      attempts: failed,
      now: 0,
    });
    expect(same.machines).toEqual([]);
    expect(same.attempts.size).toBe(1);

    const moved = nextAutoLink({
      candidates: candidates([machine("box", { urls: ["https://box.example.com"] })]),
      declined: [],
      accepting,
      attempts: failed,
      now: 0,
    });
    expect(ids(moved.machines)).toEqual([id("box")]);
  });

  // JOCA: PEER-AUTO
  it("after a reconnect, tries again only once its back-off has passed, and reports a failure once", () => {
    const accepting = new Set([id("box")]);
    const plan = (
      connected: boolean,
      attempts: ReadonlyMap<EnvironmentId, AutoLinkAttempt>,
      now: number,
    ) =>
      nextAutoLink({
        candidates: candidates([machine("box", { connected })]),
        declined: [],
        accepting,
        attempts,
        now,
      });
    const first = autoLinkAttempt(machine("box"), unreachable, undefined, 0);
    expect(autoLinkFailureIsNew(undefined, first)).toBe(true);
    const away = plan(false, new Map([[id("box"), first]]), 1_000);
    expect(away.attempts.size).toBe(1);
    // Back within a minute of the failure: not yet.
    expect(plan(true, away.attempts, 30_000).machines).toEqual([]);
    const retried = plan(true, away.attempts, 60_000);
    expect(ids(retried.machines)).toEqual([id("box")]);

    // The same failure again is not reported again, and waits twice as long.
    const second = autoLinkAttempt(machine("box"), unreachable, first, 60_000);
    expect(autoLinkFailureIsNew(first, second)).toBe(false);
    const awayAgain = plan(false, new Map([[id("box"), second]]), 61_000);
    expect(plan(true, awayAgain.attempts, 150_000).machines).toEqual([]);
    expect(ids(plan(true, awayAgain.attempts, 180_000).machines)).toEqual([id("box")]);
    // Another failure is news.
    const other = autoLinkAttempt(
      machine("box"),
      { kind: "failed", failure: "code_refused", detail: "Refused." },
      second,
      180_000,
    );
    expect(autoLinkFailureIsNew(second, other)).toBe(true);
  });

  it("waits for a machine just linked to show as linked, then forgets the attempt", () => {
    const accepting = new Set([id("box")]);
    const linked = new Map([
      [id("box"), autoLinkAttempt(machine("box"), { kind: "linked" }, undefined, 0)],
    ]);
    expect(
      nextAutoLink({
        candidates: candidates([machine("box")]),
        declined: [],
        accepting,
        attempts: linked,
        now: 0,
      }).machines,
    ).toEqual([]);
    const listed = nextAutoLink({
      candidates: candidates([machine("box", { linked: true })]),
      declined: [],
      accepting,
      attempts: linked,
      now: 0,
    });
    expect(listed.attempts.size).toBe(0);
    // Expired later, it reads as unlinked and is linked again.
    expect(
      ids(
        nextAutoLink({
          candidates: candidates([machine("box")]),
          declined: [],
          accepting,
          attempts: listed.attempts,
          now: 0,
        }).machines,
      ),
    ).toEqual([id("box")]);
  });
});

describe("linkBackOffer", () => {
  const source = {
    environmentId: id("source"),
    connected: true,
    writable: true,
    urls: ["https://source.example.ts.net"],
  };
  const target = { connected: true, offersLinks: true, writable: true, links: [] };
  const offer = (overrides: {
    readonly source?: Partial<typeof source>;
    readonly target?: Partial<Parameters<typeof linkBackOffer>[0]["target"]> | null;
  }) =>
    linkBackOffer({
      source: { ...source, ...overrides.source },
      target: overrides.target === null ? null : { ...target, ...overrides.target },
    });

  it("is offered only when the client can make the reverse link with no pasted code", () => {
    expect(offer({})).toEqual({ kind: "offered" });
    // An expired reverse link no longer counts: linking back renews it.
    expect(
      offer({ target: { links: [{ environmentId: id("source"), status: "expired" }] } }),
    ).toEqual({ kind: "offered" });
    expect(
      offer({ target: { links: [{ environmentId: id("other"), status: "reachable" }] } }),
    ).toEqual({ kind: "offered" });
  });

  it("says nothing where the user would not expect it", () => {
    for (const hidden of [
      offer({ target: null }),
      offer({ target: { connected: false } }),
      offer({ source: { connected: false } }),
      // Not known yet, or already linked back: offering could replace a working token.
      offer({ target: { links: null } }),
      offer({ target: { links: [{ environmentId: id("source"), status: "reachable" }] } }),
      offer({ target: { links: [{ environmentId: id("source"), status: "unreachable" }] } }),
    ]) {
      expect(hidden).toEqual({ kind: "hidden" });
    }
  });

  it("reports no source blocker once the target is linked back", () => {
    const linkedBack = [{ environmentId: id("source"), status: "reachable" as const }];
    const expired = [{ environmentId: id("source"), status: "expired" as const }];
    expect(offer({ source: { writable: false }, target: { links: linkedBack } })).toEqual({
      kind: "hidden",
    });
    expect(offer({ source: { urls: [] }, target: { links: linkedBack } })).toEqual({
      kind: "hidden",
    });
    expect(offer({ source: { writable: false }, target: { links: expired } })).toEqual({
      kind: "blocked",
      reason: "source_no_access",
    });
    expect(offer({ source: { urls: [] }, target: { links: null } })).toEqual({
      kind: "blocked",
      reason: "source_no_address",
    });
  });
});

describe("runLinkBatch link back", () => {
  it("links back from each eligible machine, and a reverse failure keeps the forward link", async () => {
    const source = machine("source");
    const reverse: Array<unknown> = [];
    const minted: Array<string> = [];
    const outcomes = await runLinkBatch({
      machines: [machine("a"), machine("b"), machine("c"), machine("d")],
      access: "full-access",
      mint: async (environmentId) => {
        minted.push(environmentId);
        return Result.succeed(`code-for-${environmentId}`);
      },
      link: async (input) =>
        input.expectedLabel === "d" ? Result.fail(new Error("refused")) : Result.succeed(null),
      back: {
        source,
        targets: new Set([id("a"), id("b"), id("d")]),
        link: async (environmentId, input) => {
          reverse.push([environmentId, input]);
          return environmentId === id("b")
            ? Result.fail(
                new PeerLinkError({ reason: "unreachable", message: "source did not answer." }),
              )
            : Result.succeed(null);
        },
      },
      refreshLinks: () => {},
    });
    expect(Object.fromEntries(outcomes)).toEqual({
      [id("a")]: { kind: "linked", back: { kind: "linked" } },
      [id("b")]: {
        kind: "linked",
        back: { kind: "failed", failure: "unreachable", detail: "source did not answer." },
      },
      // Not eligible, so not attempted.
      [id("c")]: { kind: "linked" },
      // Its own link failed, so nothing links back.
      [id("d")]: { kind: "failed", failure: "other", detail: null },
    });
    // The reverse link is made on the machine, with a code minted on the source for it.
    expect(reverse[0]).toEqual([
      id("a"),
      {
        url: "https://source.example.ts.net",
        alternateUrls: ["http://100.64.0.1:3773"],
        expectedEnvironmentId: id("source"),
        expectedLabel: "source",
        pairingCode: `code-for-${id("source")}`,
        access: "full-access",
      },
    ]);
    expect(minted.filter((environmentId) => environmentId === id("source")).length).toBe(2);
    expect(linkBatchSummary(outcomes)).toEqual({ linked: 3, failed: [id("d")] });
  });
});
