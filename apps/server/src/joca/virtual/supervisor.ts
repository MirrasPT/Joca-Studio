// Joca Studio — the server's end of the supervisor inside the computer: JSON lines both ways.
// Requests carry what the vault and the person type, so nothing here logs them.
import { JocaVirtualError } from "@t3tools/contracts";
import type * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { failed, tail } from "./host.ts";

const Message = Schema.fromJsonString(
  Schema.Struct({
    event: Schema.optional(Schema.String),
    assistant: Schema.optional(Schema.String),
    id: Schema.optional(Schema.Number),
    ok: Schema.optional(Schema.Boolean),
    result: Schema.optional(Schema.Unknown),
    reason: Schema.optional(Schema.String),
    error: Schema.optional(Schema.String),
  }),
);
const decode = Schema.decodeUnknownOption(Message);
const encode = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

export interface Supervisor {
  readonly request: (
    message: Record<string, unknown>,
    timeout: Duration.Input,
  ) => Effect.Effect<unknown, JocaVirtualError>;
  /** Closes every screen cleanly, so browsers keep their logins, then ends the process. */
  readonly close: Effect.Effect<void>;
}

export interface SupervisorEvents {
  /** A screen ended by itself. */
  readonly screenClosed: (assistant: string) => void;
  /** The process is gone, asked for or not. */
  readonly ended: () => void;
}

export const connect = Effect.fn("JocaVirtual.connect")(function* (
  inside: { readonly command: string; readonly args: ReadonlyArray<string> },
  events: SupervisorEvents,
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const scope = yield* Scope.make();
  const child = yield* spawner
    .spawn(
      ChildProcess.make(inside.command, [...inside.args], {
        shell: false,
        forceKillAfter: "5 seconds",
      }),
    )
    .pipe(
      Scope.provide(scope),
      Effect.tapError(() => Scope.close(scope, Exit.void)),
      Effect.mapError((error) => failed(error.message)),
    );

  const input = yield* Queue.unbounded<string, Cause.Done>();
  const ready = yield* Deferred.make<void, JocaVirtualError>();
  const pending = new Map<number, Deferred.Deferred<unknown, JocaVirtualError>>();
  let errors = "";
  let alive = true;
  let sent = 0;

  yield* Stream.fromQueue(input).pipe(
    Stream.encodeText,
    Stream.run(child.stdin),
    Effect.ignore,
    Effect.forkIn(scope),
  );
  yield* child.stderr.pipe(
    Stream.decodeText(),
    Stream.runForEach((text) =>
      Effect.sync(() => {
        errors = (errors + text).slice(-2000);
      }),
    ),
    Effect.ignore,
    Effect.forkIn(scope),
  );

  const receive = Effect.fnUntraced(function* (line: string) {
    const message = Option.getOrUndefined(decode(line));
    if (!message) return;
    if (message.event === "ready") return yield* Deferred.succeed(ready, undefined);
    if (message.event === "closed" && message.assistant) {
      return events.screenClosed(message.assistant);
    }
    const waiting = message.id === undefined ? undefined : pending.get(message.id);
    if (!waiting) return;
    if (message.ok) return yield* Deferred.succeed(waiting, message.result);
    return yield* Deferred.fail(
      waiting,
      message.reason === "noScreen"
        ? new JocaVirtualError({ reason: "noScreen" })
        : failed(message.error ?? "the computer failed"),
    );
  });

  const end = Effect.suspend(() => {
    alive = false;
    events.ended();
    const gone = failed(tail(errors) || "the computer stopped");
    return Deferred.fail(ready, gone).pipe(
      Effect.andThen(
        Effect.forEach(pending.values(), (waiting) => Deferred.fail(waiting, gone), {
          discard: true,
        }),
      ),
    );
  });
  yield* child.stdout.pipe(
    Stream.decodeText(),
    Stream.splitLines,
    Stream.runForEach(receive),
    Effect.ignore,
    Effect.ensuring(end),
    Effect.forkIn(scope),
  );

  const close = Effect.suspend(() => {
    // The end of its input is the supervisor's cue to close the screens.
    return Queue.end(input).pipe(
      Effect.andThen(child.exitCode.pipe(Effect.timeoutOption("40 seconds"), Effect.ignore)),
      Effect.andThen(Scope.close(scope, Exit.void)),
    );
  });

  const supervisor: Supervisor = {
    request: (message, timeout) =>
      Effect.suspend(() => {
        if (!alive) return Effect.fail(failed("the computer stopped"));
        const id = ++sent;
        return Deferred.make<unknown, JocaVirtualError>().pipe(
          Effect.tap((waiting) => Effect.sync(() => pending.set(id, waiting))),
          Effect.tap(() => Queue.offer(input, `${encode({ ...message, id })}\n`)),
          Effect.flatMap((waiting) =>
            Deferred.await(waiting).pipe(
              Effect.timeoutOrElse({
                duration: timeout,
                orElse: () => Effect.fail(failed("the computer did not answer")),
              }),
            ),
          ),
          Effect.ensuring(Effect.sync(() => pending.delete(id))),
        );
      }),
    close,
  };

  yield* Deferred.await(ready).pipe(
    Effect.timeoutOrElse({
      duration: "2 minutes",
      orElse: () => Effect.fail(failed(tail(errors) || "the computer did not start")),
    }),
    Effect.tapError(() => close),
  );
  return supervisor;
});
