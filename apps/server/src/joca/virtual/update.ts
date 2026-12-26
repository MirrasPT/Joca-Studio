// Joca Studio — the assistants' computer gets its programs' fixes when it turns on, once a week.
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";

const EVERY_MS = 7 * 24 * 60 * 60_000;

export const NOT_UPDATED =
  "The assistants' computer could not be updated, so it started as it was. It will try again next time.";

/**
 * Runs `upgrade` when the last one that worked is a week old or more, and writes the date down only
 * after it worked. Never fails: gives back the sentence to show when it could not.
 */
export const keepUpdated = Effect.fn("JocaVirtual.keepUpdated")(function* <E>(
  fs: FileSystem.FileSystem,
  stampFile: string,
  upgrade: Effect.Effect<void, E>,
) {
  const now = yield* Clock.currentTimeMillis;
  const last = Number(yield* fs.readFileString(stampFile).pipe(Effect.orElseSucceed(() => null)));
  // A date ahead of the clock says nothing about how old the programs are.
  if (last > 0 && last <= now && now - last < EVERY_MS) return null;
  return yield* upgrade.pipe(
    Effect.andThen(fs.writeFileString(stampFile, String(now))),
    Effect.as(null),
    Effect.catch((error) =>
      Effect.logWarning("Could not update the assistants' computer", { error }).pipe(
        Effect.as(NOT_UPDATED),
      ),
    ),
  );
});
