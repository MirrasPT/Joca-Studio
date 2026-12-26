import {
  JocaPersonSettingsError,
  type JocaVoiceShortcutAnswer,
  type JocaVoiceShortcutAsk,
  type KeybindingShortcut,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

type Ask = JocaVoiceShortcutAsk;
type Answer = JocaVoiceShortcutAnswer;

/** Talks to the app open on this computer, the only one that can register keys for every program. */
export class JocaAtalhoGlobal extends Context.Service<
  JocaAtalhoGlobal,
  {
    readonly asks: Stream.Stream<{ readonly asks: ReadonlyArray<Ask> }>;
    readonly answer: (answer: Answer) => Effect.Effect<void>;
    /** Whether an app that can answer is open now. */
    readonly open: Effect.Effect<boolean>;
    /** Without `change`, only says which keys work now. */
    readonly ask: (change?: {
      readonly shortcut: KeybindingShortcut | null;
    }) => Effect.Effect<Answer, JocaPersonSettingsError>;
  }
>()("t3/joca/definicoes/JocaAtalhoGlobal") {}

export const layer = Layer.effect(
  JocaAtalhoGlobal,
  Effect.gen(function* () {
    const pending = yield* SubscriptionRef.make<ReadonlyArray<Ask>>([]);
    const waiting = new Map<string, Deferred.Deferred<Answer>>();
    const followers = yield* Ref.make(0);
    let last = 0;

    const ask: JocaAtalhoGlobal["Service"]["ask"] = Effect.fn("JocaAtalhoGlobal.ask")(
      function* (change) {
        if ((yield* Ref.get(followers)) === 0) {
          return yield* new JocaPersonSettingsError({
            detail: "The app is not open on this computer, so its keys cannot be read or changed.",
          });
        }
        last += 1;
        const requestId = `voice-shortcut-${last}`;
        const answered = yield* Deferred.make<Answer>();
        waiting.set(requestId, answered);
        yield* SubscriptionRef.update(pending, (asks) => [
          ...asks,
          { requestId, ...(change === undefined ? {} : { change }) },
        ]);
        return yield* Deferred.await(answered).pipe(
          Effect.timeoutOrElse({
            duration: "10 seconds",
            orElse: () =>
              Effect.fail(
                new JocaPersonSettingsError({
                  detail: "The app on this computer did not say which keys it registered.",
                }),
              ),
          }),
          Effect.ensuring(
            Effect.suspend(() => {
              waiting.delete(requestId);
              return SubscriptionRef.update(pending, (asks) =>
                asks.filter((one) => one.requestId !== requestId),
              );
            }),
          ),
        );
      },
    );

    return JocaAtalhoGlobal.of({
      asks: Stream.unwrap(
        Effect.acquireRelease(
          Ref.update(followers, (count) => count + 1),
          () => Ref.update(followers, (count) => count - 1),
        ).pipe(Effect.as(SubscriptionRef.changes(pending).pipe(Stream.map((asks) => ({ asks }))))),
      ),
      answer: Effect.fn("JocaAtalhoGlobal.answer")(function* (answer) {
        const answered = waiting.get(answer.requestId);
        if (answered !== undefined) yield* Deferred.succeed(answered, answer);
      }),
      open: Ref.get(followers).pipe(Effect.map((count) => count > 0)),
      ask,
    });
  }),
);
