// T3 Connect is gone. The account session it saved here is a credential of another company's
// service, so each start removes it.
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

export const removeConnectSession = Effect.fn("desktop.removeConnectSession")(function* (
  stateDir: string,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  // A failure never stops the app from opening.
  yield* fileSystem
    .remove(path.join(stateDir, "clerk"), { recursive: true, force: true })
    .pipe(
      Effect.catch((cause) =>
        Effect.logWarning("Could not remove the T3 Connect session.", { cause }),
      ),
    );
});
