import type { JocaAssistantMoveResult } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import type { JocaVaultOutcome } from "./jocaCofre.ts";
import { moveAssistant, turnOnHere } from "./joca-passar.ts";

const ok = <A>(value: A): JocaVaultOutcome<A> => ({ _tag: "Success", value });
const lost: JocaVaultOutcome<never> = { _tag: "Failure", error: "connection lost" };

const absent: JocaAssistantMoveResult = { move: null, here: "absent" };
const running: JocaAssistantMoveResult = { move: null, here: "present" };
const arriving: JocaAssistantMoveResult = { move: null, here: "arriving" };
const stopped: JocaAssistantMoveResult = {
  move: { kind: "left", machine: "Mac", at: "2026-12-23T10:00:00.000Z", routines: 1 },
  here: "present",
};

/** Brought in by a move and not turned on yet. */
const landed: JocaAssistantMoveResult = {
  move: { ...stopped.move!, kind: "arrived", closed: true },
  here: "present",
};

/** A move where only the given steps go wrong; `calls` is what was asked of the machines. */
const move = async (answers: {
  readonly there?: ReadonlyArray<JocaVaultOutcome<JocaAssistantMoveResult>>;
  readonly here?: JocaVaultOutcome<JocaAssistantMoveResult>;
  readonly leave?: JocaVaultOutcome<{ readonly package: string }>;
  readonly receive?: JocaVaultOutcome<{ readonly leftOut?: number }>;
  readonly close?: JocaVaultOutcome<unknown>;
}) => {
  const calls: Array<string> = [];
  const there = [...(answers.there ?? [ok(absent), ok(absent)])];
  const outcome = await moveAssistant({
    there: async () => there.shift() ?? lost,
    here: async () => answers.here ?? ok(running),
    leave: async () => answers.leave ?? ok({ package: "bia" }),
    receive: async () => answers.receive ?? ok({}),
    closeHere: async () => {
      calls.push("closeHere");
      return answers.close ?? ok(null);
    },
    startThere: async () => {
      calls.push("startThere");
      return ok({ failed: 0 });
    },
    startHere: async () => {
      calls.push("startHere");
      return ok(null);
    },
  });
  return { outcome, calls };
};

describe("moving an assistant when the connection drops", () => {
  it("tells the truth when the answer of leaving is lost: stopped, or not known", async () => {
    for (const here of [ok(stopped), lost]) {
      const { outcome, calls } = await move({ leave: lost, here });
      expect(outcome).toMatchObject({ _tag: "Failed", stillStopped: true });
      expect(calls).toEqual([]);
    }
    const { outcome } = await move({ leave: lost, here: ok(running) });
    expect(outcome).toMatchObject({ _tag: "Failed", stillStopped: false });
  });

  it("turns back on here only when the other computer says it does not have it", async () => {
    for (const after of [ok(absent), ok(stopped)]) {
      const { outcome, calls } = await move({ receive: lost, there: [ok(absent), after] });
      expect(outcome).toMatchObject({ _tag: "Failed", stillStopped: false, mayBeThere: false });
      expect(calls).toEqual(["startHere"]);
    }
  });

  it("goes on over there when only the answer of arriving was lost", async () => {
    for (const before of [ok(absent), ok(stopped)]) {
      const { outcome, calls } = await move({ receive: lost, there: [before, ok(running)] });
      expect(outcome).toEqual({
        _tag: "Moved",
        routinesOff: false,
        stoppedThere: false,
        chatUnconfirmed: true,
      });
      expect(calls).toEqual(["closeHere", "startThere"]);
    }
  });

  it("starts there only once the one here is closed", async () => {
    const { outcome, calls } = await move({});
    expect(outcome).toEqual({ _tag: "Moved", routinesOff: false, stoppedThere: false });
    expect(calls).toEqual(["closeHere", "startThere"]);
    const open = await move({ close: lost });
    expect(open.outcome).toMatchObject({ _tag: "Failed", stillStopped: true, mayBeThere: true });
    expect(open.calls).toEqual(["closeHere"]);
  });

  it("says what stayed behind whenever it is known, and doubts only a lost answer", async () => {
    const leave = ok({ package: '{"deFora":3}' });
    // It answered and only closing here failed: nothing about the chat is in doubt.
    const answered = await move({ leave, receive: ok({ leftOut: 3 }), close: lost });
    expect(answered.outcome).toEqual({
      _tag: "Failed",
      error: "connection lost",
      stillStopped: true,
      mayBeThere: true,
      leftOut: 3,
    });
    // The answer was lost: the package still says what was not sent.
    const open = await move({
      leave,
      receive: lost,
      close: lost,
      there: [ok(absent), ok(running)],
    });
    expect(open.outcome).toMatchObject({ _tag: "Failed", leftOut: 3, chatUnconfirmed: true });
    const moved = await move({ leave, receive: lost, there: [ok(absent), ok(running)] });
    expect(moved.outcome).toMatchObject({ _tag: "Moved", leftOut: 3, chatUnconfirmed: true });
    const doubt = await move({ leave, receive: lost, there: [ok(absent), lost] });
    expect(doubt.outcome).toMatchObject({ _tag: "Failed", mayBeThere: true, leftOut: 3 });
    // It is not there, so nothing stayed behind: it all did.
    const back = await move({ leave, receive: lost, there: [ok(absent), ok(absent)] });
    expect(back.outcome).not.toHaveProperty("leftOut");
  });

  it("works on here when what an earlier try left there is still off", async () => {
    const { outcome, calls } = await move({ receive: lost, there: [ok(landed), ok(landed)] });
    expect(outcome).toMatchObject({ _tag: "Failed", stillStopped: false, mayBeThere: false });
    expect(calls).toEqual(["startHere"]);
  });

  it("leaves both stopped in doubt", async () => {
    const doubts: ReadonlyArray<ReadonlyArray<JocaVaultOutcome<JocaAssistantMoveResult>>> = [
      [ok(absent), lost],
      [ok(absent), ok(arriving)],
      // An older version does not say.
      [ok(absent), ok({ move: null })],
      // It was running there before: whose it is cannot be told.
      [ok(running), ok(running)],
      [lost, ok(running)],
    ];
    for (const there of doubts) {
      const { outcome, calls } = await move({ receive: lost, there });
      expect(outcome).toMatchObject({ _tag: "Failed", stillStopped: true, mayBeThere: true });
      expect(calls).toEqual([]);
    }
  });
});

describe("turn on here", () => {
  const turnOn = async (
    stopThere: (() => Promise<JocaVaultOutcome<unknown>>) | null,
    confirmed: boolean,
  ) => {
    const calls: Array<string> = [];
    const outcome = await turnOnHere({
      stopThere:
        stopThere === null
          ? null
          : () => {
              calls.push("stopThere");
              return stopThere();
            },
      confirmAlone: async () => {
        calls.push("confirm");
        return confirmed;
      },
      startHere: async () => {
        calls.push("startHere");
        return ok(null);
      },
    });
    return { outcome: outcome._tag, calls };
  };

  it("stops them on the other computer first, and starts nothing when that fails", async () => {
    expect(await turnOn(async () => ok(null), false)).toEqual({
      outcome: "Started",
      calls: ["stopThere", "startHere"],
    });
    expect(await turnOn(async () => lost, true)).toEqual({
      outcome: "Failed",
      calls: ["stopThere"],
    });
  });

  it("asks before starting when the other computer is out of reach", async () => {
    expect(await turnOn(null, false)).toEqual({ outcome: "Cancelled", calls: ["confirm"] });
    expect(await turnOn(null, true)).toEqual({
      outcome: "Started",
      calls: ["confirm", "startHere"],
    });
  });
});
