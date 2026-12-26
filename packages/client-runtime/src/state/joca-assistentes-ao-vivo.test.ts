import { describe, expect, it } from "@effect/vitest";
import type { EnvironmentConnectionPhase } from "../connection/presentation.ts";
import {
  AssistantId,
  EnvironmentId,
  JocaAssistantsError,
  type JocaAssistantsSnapshot,
  ProjectId,
  ThreadId,
  WS_METHODS,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as TestClock from "effect/testing/TestClock";

import {
  AVAILABLE_CONNECTION_STATE,
  type PreparedConnection,
  PrimaryConnectionTarget,
  type SupervisorConnectionState,
} from "../connection/model.ts";
import * as EnvironmentSupervisor from "../connection/supervisor.ts";
import type { WsRpcProtocolClient } from "../rpc/protocol.ts";
import type * as RpcSession from "../rpc/session.ts";
import {
  followJocaAssistants,
  type JocaAssistantsReading,
  jocaFolderChatsAreListed,
  jocaMachineNotice,
} from "./joca-assistentes-ao-vivo.ts";
import { EnvironmentQueryStore } from "./queryPersistence.ts";

const VAZIA: JocaAssistantsSnapshot = { assistants: [], suspendedAt: null, import: null };
const PARADA: JocaAssistantsSnapshot = { ...VAZIA, suspendedAt: "2026-12-01T10:00:00.000Z" };

/** `answers` says what each request gets; the last one repeats. */
const machine = Effect.fnUntraced(function* (
  answers: ReadonlyArray<Stream.Stream<JocaAssistantsSnapshot, JocaAssistantsError>>,
  records: Map<string, string>,
) {
  let requests = 0;
  const client = {
    [WS_METHODS.jocaAssistantsSubscribe]: () => answers[Math.min(requests++, answers.length - 1)],
  } as unknown as WsRpcProtocolClient;
  const session: RpcSession.RpcSession = {
    client,
    initialConfig: Effect.never,
    subscribeServerConfig: () => Stream.never,
    ready: Effect.void,
    probe: Effect.void,
    inboundFrames: Effect.succeed(0),
    awaitingReply: Effect.succeed(false),
    closed: Effect.never,
  };
  const supervisor = EnvironmentSupervisor.EnvironmentSupervisor.of({
    target: new PrimaryConnectionTarget({
      environmentId: EnvironmentId.make("casa"),
      label: "Casa",
      httpBaseUrl: "https://casa.example.test",
      wsBaseUrl: "wss://casa.example.test",
    }),
    state: yield* SubscriptionRef.make<SupervisorConnectionState>(AVAILABLE_CONNECTION_STATE),
    session: yield* SubscriptionRef.make(
      answers.length === 0 ? Option.none<RpcSession.RpcSession>() : Option.some(session),
    ),
    prepared: yield* SubscriptionRef.make(Option.none<PreparedConnection>()),
    connect: Effect.void,
    disconnect: Effect.void,
    retryNow: Effect.void,
  });
  const readings = yield* Queue.unbounded<JocaAssistantsReading>();
  yield* followJocaAssistants.pipe(
    Stream.runForEach((reading) => Queue.offer(readings, reading)),
    Effect.provideService(EnvironmentSupervisor.EnvironmentSupervisor, supervisor),
    Effect.provideService(EnvironmentQueryStore, {
      load: (environmentId, key) =>
        Effect.sync(() => Option.fromUndefinedOr(records.get(`${environmentId}:${key}`))),
      save: (environmentId, key, payload) =>
        Effect.sync(() => void records.set(`${environmentId}:${key}`, payload)),
    }),
    Effect.forkScoped,
  );
  return { next: Queue.take(readings), requests: () => requests };
});

describe("followJocaAssistants", () => {
  it.effect("shows the last list while its machine is off, from an earlier launch", () =>
    Effect.gen(function* () {
      const records = new Map<string, string>();
      const on = yield* machine([Stream.concat(Stream.make(PARADA), Stream.never)], records);
      yield* on.next;
      expect(yield* on.next).toEqual({ snapshot: PARADA, problem: null });

      const off = yield* machine([], records);
      expect(yield* off.next).toEqual({ snapshot: PARADA, problem: null });
    }).pipe(Effect.scoped),
  );

  it.effect("says a machine is from before assistants, and does not insist", () =>
    Effect.gen(function* () {
      const old = yield* machine(
        [Stream.die(`Unknown request tag: ${WS_METHODS.jocaAssistantsSubscribe}`)],
        new Map(),
      );
      yield* old.next;
      expect(yield* old.next).toEqual({ snapshot: null, problem: "old-version" });
      yield* TestClock.adjust("1 hour");
      expect(old.requests()).toBe(1);
    }).pipe(Effect.scoped),
  );

  it.effect("asks again, ever later, after a list that could not be read", () =>
    Effect.gen(function* () {
      const unreadable = Stream.fail(new JocaAssistantsError({ reason: "io", detail: "disk" }));
      const casa = yield* machine(
        [unreadable, Stream.die("boom"), Stream.concat(Stream.make(VAZIA), Stream.never)],
        new Map(),
      );
      yield* casa.next;
      expect(yield* casa.next).toEqual({ snapshot: null, problem: "unreadable" });
      yield* TestClock.adjust("1 second");
      expect(yield* casa.next).toEqual({ snapshot: null, problem: "unreadable" });
      const answer = yield* Effect.forkChild(casa.next);
      yield* TestClock.adjust("1 minute");
      expect(yield* Fiber.join(answer)).toEqual({ snapshot: VAZIA, problem: null });
      expect(casa.requests()).toBe(3);
    }).pipe(Effect.scoped),
  );
});

describe("what a machine without a list means", () => {
  const nothing: JocaAssistantsReading = { snapshot: null, problem: null };
  const old: JocaAssistantsReading = { snapshot: null, problem: "old-version" };
  const project = { id: "projeto", workspaceRoot: "C:\\dados\\assistentes\\bia" };
  const bia = {
    id: AssistantId.make("bia"),
    state: "ready",
    projectId: ProjectId.make("projeto"),
    mainThreadId: ThreadId.make("chat"),
  } as const;

  const at = (connectionState: EnvironmentConnectionPhase, isEnabled = true) => ({
    connectionState,
    isEnabled,
  });

  it("tells connecting, off, loading and an old version apart", () => {
    expect(jocaMachineNotice(at("connecting"), nothing)).toBe("connecting");
    expect(jocaMachineNotice(at("available"), null)).toBe("connecting");
    expect(jocaMachineNotice(at("available", false), null)).toBe("off");
    expect(jocaMachineNotice(at("reconnecting"), nothing)).toBe("off");
    expect(jocaMachineNotice(at("offline"), null)).toBe("off");
    expect(jocaMachineNotice(at("offline"), { snapshot: VAZIA, problem: null })).toBeNull();
    expect(jocaMachineNotice(at("connected"), nothing)).toBe("loading");
    expect(jocaMachineNotice(at("connected"), old)).toBe("old-version");
    expect(jocaMachineNotice(at("connected"), { snapshot: VAZIA, problem: null })).toBeNull();
  });

  it("lists the folder's chats once nobody will say which one is permanent", () => {
    for (const notice of ["old-version", "unreadable", "off"] as const) {
      expect(jocaFolderChatsAreListed(notice, null, project)).toBe(true);
    }
    for (const notice of ["connecting", "loading", null] as const) {
      expect(jocaFolderChatsAreListed(notice, null, project)).toBe(false);
    }
    expect(jocaFolderChatsAreListed(null, [bia], project)).toBe(true);
    const creating = { ...bia, state: "creating", projectId: null, mainThreadId: null } as const;
    expect(jocaFolderChatsAreListed(null, [creating], project)).toBe(false);
    expect(jocaFolderChatsAreListed(null, [creating], { ...project, workspaceRoot: "/x" })).toBe(
      true,
    );
  });
});
