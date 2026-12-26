import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import { removeConnectSession } from "./t3ConnectSession.ts";

it.layer(NodeServices.layer)("removeConnectSession", (it) => {
  it.effect("removes only the folder the T3 Connect session was saved in", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const stateDir = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-connect-session-" });
      yield* fileSystem.makeDirectory(`${stateDir}/clerk`);
      yield* fileSystem.writeFileString(`${stateDir}/clerk/store.json`, "{}");
      yield* fileSystem.writeFileString(`${stateDir}/settings.json`, "{}");

      yield* removeConnectSession(stateDir);
      // Nothing left to remove is not a failure.
      yield* removeConnectSession(stateDir);

      expect(yield* fileSystem.readDirectory(stateDir)).toEqual(["settings.json"]);
    }),
  );
});
