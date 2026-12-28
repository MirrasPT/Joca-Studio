import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import {
  JOCA_CONTROL_OWNER_FILE,
  type JocaAssistantsSnapshot,
  type JocaControlDesktopPedido,
  type JocaControlDesktopResposta,
  type JocaControlOwner,
  ThreadId,
} from "@t3tools/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { TestClock } from "effect/testing";

import * as ServerConfig from "../../config.ts";
import * as DesktopBrowserChannel from "../../preview/DesktopBrowserChannel.ts";
import * as PreviewAgentActivity from "../../preview/PreviewAgentActivity.ts";
import * as JocaAssistentes from "../assistentes/JocaAssistentes.ts";
import * as JocaControlo from "./JocaControlo.ts";

const thread = ThreadId.make("thread-1");

/** The real channel of a server with no desktop, answering as an attached one would. */
const layerChannel = (control: DesktopBrowserChannel.DesktopBrowserChannel["Service"]["control"]) =>
  Layer.effect(
    DesktopBrowserChannel.DesktopBrowserChannel,
    Effect.map(DesktopBrowserChannel.DesktopBrowserChannel, (absent) => ({
      ...absent,
      available: true,
      control,
    })),
  ).pipe(Layer.provide(DesktopBrowserChannel.layer));

const layerFor = (
  answer: (pedido: JocaControlDesktopPedido) => Effect.Effect<JocaControlDesktopResposta>,
  snapshots: Stream.Stream<JocaAssistantsSnapshot> = Stream.empty,
) =>
  JocaControlo.layerWithoutDependencies.pipe(
    Layer.provide(
      Layer.mergeAll(
        layerChannel(answer),
        Layer.succeed(JocaAssistentes.JocaAssistentes, { mudancas: snapshots } as never),
      ),
    ),
    Layer.provideMerge(PreviewAgentActivity.layer),
    Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "t3-joca-controlo-" })),
    Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  );

const ready = () => Effect.succeed({ ready: true });

const ownerWrites = (owner: Partial<JocaControlOwner>) =>
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    const path = yield* Path.Path;
    const fs = yield* FileSystem.FileSystem;
    yield* fs.writeFileString(
      path.join(config.stateDir, JOCA_CONTROL_OWNER_FILE),
      JSON.stringify({ stops: 0, stopped: false, paused: false, modes: {}, ...owner }),
    );
  });

describe("computer control", () => {
  it.live("an action waiting for the owner never runs after Stop", () =>
    Effect.gen(function* () {
      const control = yield* JocaControlo.JocaControlo;
      const since = yield* control.start;
      yield* ownerWrites({ paused: true });
      const waiting = yield* control.gate(since).pipe(Effect.flip, Effect.forkChild);
      yield* ownerWrites({ stops: 1, stopped: true });
      expect((yield* Fiber.join(waiting)).message).toContain("pressed Stop");
    }).pipe(Effect.provide(layerFor(ready))),
  );

  it.effect("a call that started before a Stop stays dead after the owner resumes", () =>
    Effect.gen(function* () {
      const control = yield* JocaControlo.JocaControlo;
      const since = yield* control.start;
      yield* ownerWrites({ stops: 1, stopped: false });
      expect((yield* control.gate(since).pipe(Effect.flip)).message).toContain("pressed Stop");
      // A call made afterwards runs again.
      yield* control.gate(yield* control.start);
    }).pipe(Effect.provide(layerFor(ready))),
  );

  it.live("treats an unreadable order file as stopped", () =>
    Effect.gen(function* () {
      const control = yield* JocaControlo.JocaControlo;
      const config = yield* ServerConfig.ServerConfig;
      const path = yield* Path.Path;
      const fs = yield* FileSystem.FileSystem;
      yield* fs.writeFileString(path.join(config.stateDir, JOCA_CONTROL_OWNER_FILE), "{ half");
      expect((yield* control.start.pipe(Effect.flip)).message).toContain("pressed Stop");
    }).pipe(Effect.provide(layerFor(ready))),
  );

  it.effect("does not open when the desktop cannot offer the Stop shortcut", () =>
    Effect.gen(function* () {
      const control = yield* JocaControlo.JocaControlo;
      const error = yield* control.open(thread, "Ana").pipe(Effect.flip);
      expect(error.message).toContain("Ctrl+Alt+Shift+Esc");
      expect(yield* control.update(thread, { target: null })).toBeUndefined();
    }).pipe(
      Effect.provide(
        layerFor(() =>
          Effect.succeed({ ready: false, reason: "shortcut", shortcut: "Ctrl+Alt+Shift+Esc" }),
        ),
      ),
    ),
  );

  it.live("Stop everything cuts the action in flight", () =>
    Effect.gen(function* () {
      const snapshots = yield* Queue.unbounded<JocaAssistantsSnapshot>();
      const halted = yield* Deferred.make<number>();
      yield* Effect.gen(function* () {
        const control = yield* JocaControlo.JocaControlo;
        yield* control.open(thread, "Ana");
        yield* Queue.offer(snapshots, {
          assistants: [],
          suspendedAt: "2026-01-01T00:00:00.000Z",
        } as unknown as JocaAssistantsSnapshot);
        expect(yield* Deferred.await(halted)).toBe(1);
      }).pipe(
        Effect.provide(
          layerFor(
            (pedido) =>
              (pedido.halt ? Deferred.succeed(halted, pedido.sessions.length) : Effect.void).pipe(
                Effect.as({ ready: true }),
              ),
            Stream.fromQueue(snapshots),
          ),
        ),
      );
    }),
  );

  it.live("only the owner turns «together» on, and the choice outlives the session", () =>
    Effect.gen(function* () {
      const control = yield* JocaControlo.JocaControlo;
      expect(yield* control.open(thread, "Ana", "together")).toBe("separate");
      yield* ownerWrites({ modes: { [thread]: "together" } });
      expect(yield* control.open(thread, "Ana")).toBe("together");
      yield* control.close(thread);
      expect(yield* control.open(thread, "Ana")).toBe("together");
      // Asking to stay apart is the agent's to do, until the owner presses the button again.
      expect(yield* control.open(thread, "Ana", "separate")).toBe("separate");
      yield* ownerWrites({ modes: { [thread]: "together" }, clicks: { [thread]: 1 } });
      expect(yield* control.open(thread, "Ana")).toBe("together");
    }).pipe(Effect.provide(layerFor(ready))),
  );

  it.live("tells the chat once that its request ended unanswered with its turn", () =>
    Effect.gen(function* () {
      const ended = yield* Queue.unbounded<ReadonlyArray<string>>();
      yield* Effect.gen(function* () {
        const control = yield* JocaControlo.JocaControlo;
        const activity = yield* PreviewAgentActivity.PreviewAgentActivity;
        const turn = Effect.fnUntraced(function* (owner: Partial<JocaControlOwner>) {
          yield* ownerWrites(owner);
          const end = yield* activity.begin(thread);
          yield* control.open(thread, "Ana", "together");
          expect(yield* control.askExpired(thread)).toBe(false);
          yield* end;
          // The turn's end is handled apart, and tells the desktop last.
          yield* Queue.take(ended);
        });
        yield* turn({});
        expect(yield* control.askExpired(thread)).toBe(true);
        expect(yield* control.askExpired(thread)).toBe(false);
        // The owner had said yes: nothing expired.
        yield* turn({ modes: { [thread]: "together" } });
        expect(yield* control.askExpired(thread)).toBe(false);
      }).pipe(
        Effect.provide(
          layerFor((pedido) =>
            (pedido.ended === undefined ? Effect.void : Queue.offer(ended, pedido.ended)).pipe(
              Effect.as({ ready: true }),
            ),
          ),
        ),
      );
    }),
  );

  it.live("an order file that goes missing after a session means stopped", () =>
    Effect.gen(function* () {
      const control = yield* JocaControlo.JocaControlo;
      const config = yield* ServerConfig.ServerConfig;
      const path = yield* Path.Path;
      const fs = yield* FileSystem.FileSystem;
      // A new install with no session yet: nobody stopped anything.
      const since = yield* control.start;
      yield* ownerWrites({});
      yield* control.open(thread, "Ana");
      yield* fs.remove(path.join(config.stateDir, JOCA_CONTROL_OWNER_FILE));
      expect((yield* control.gate(since).pipe(Effect.flip)).message).toContain("pressed Stop");
    }).pipe(Effect.provide(layerFor(ready))),
  );

  it.effect("takes down what a chat drew, after its turn too, but never for an older message", () =>
    Effect.gen(function* () {
      const cleared: Array<ReadonlyArray<string>> = [];
      yield* Effect.gen(function* () {
        const control = yield* JocaControlo.JocaControlo;
        // Nothing drawn yet: there is nothing to take down.
        yield* control.clearDrawings(thread);
        yield* ownerWrites({});
        yield* control.open(thread, "Ana");
        yield* TestClock.setTime(1_000);
        yield* control.draw(thread, { marks: [] });
        yield* control.close(thread);
        yield* control.clearDrawings(thread, 999);
        expect(cleared).toEqual([]);
        yield* control.clearDrawings(thread, 1_000);
        yield* control.clearDrawings(thread);
        expect(cleared).toEqual([[thread]]);
      }).pipe(
        Effect.provide(
          layerFor((pedido) =>
            Effect.sync(() => {
              if (pedido.clear !== undefined) cleared.push(pedido.clear);
              return { ready: true };
            }),
          ),
        ),
      );
    }),
  );

  it.effect("holds what was already decided until the agent reads what the person said", () =>
    Effect.gen(function* () {
      const control = yield* JocaControlo.JocaControlo;
      const holds = control.unread(thread).pipe(Effect.flip, Effect.option);
      // Before the chat has the computer, its own request is not news.
      yield* control.personSaid(thread, 1);
      expect(Option.isNone(yield* holds)).toBe(true);
      yield* ownerWrites({});
      yield* control.open(thread, "Orçamentos");
      yield* control.personSaid(thread, 2);
      expect(Option.isSome(yield* holds)).toBe(true);
      yield* control.answered(thread);
      // The same message updated again is not new.
      yield* control.personSaid(thread, 2);
      expect(Option.isNone(yield* holds)).toBe(true);
      yield* control.personSaid(thread, 3);
      yield* control.close(thread);
      expect(Option.isNone(yield* holds)).toBe(true);
    }).pipe(Effect.provide(layerFor(ready))),
  );

  it.effect("asks the desktop for the monitors each time, with the session already open", () => {
    const main = { x: 0, y: 0, width: 1920, height: 1048, scale: 1, primary: true };
    let monitors = [main, { ...main, x: 1920, primary: false }];
    return Effect.gen(function* () {
      const control = yield* JocaControlo.JocaControlo;
      yield* ownerWrites({});
      yield* control.open(thread, "Ana");
      expect(yield* control.monitors).toHaveLength(2);
      monitors = [main];
      yield* control.open(thread, "Ana");
      expect(yield* control.monitors).toEqual([main]);
    }).pipe(Effect.provide(layerFor(() => Effect.sync(() => ({ ready: true, monitors })))));
  });

  it.live("acts with the real mouse only while the desktop's file lends it", () =>
    Effect.gen(function* () {
      const control = yield* JocaControlo.JocaControlo;
      const lend = (until: number) =>
        ownerWrites({ mouse: { threadId: thread, windowId: 9, until } });
      yield* ownerWrites({});
      expect((yield* control.mouseGate(thread, 9).pipe(Effect.flip)).message).toContain("not lent");
      yield* lend(Number.MAX_SAFE_INTEGER);
      yield* control.mouseGate(thread, 9);
      // Another window, and a loan whose time ran out.
      expect((yield* control.mouseGate(thread, 8).pipe(Effect.flip)).message).toContain("not lent");
      yield* lend(1);
      expect((yield* control.mouseGate(thread, 9).pipe(Effect.flip)).message).toContain("not lent");
    }).pipe(Effect.provide(layerFor(ready))),
  );
});
