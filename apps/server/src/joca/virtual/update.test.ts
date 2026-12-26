import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as TestClock from "effect/testing/TestClock";

import { keepUpdated, NOT_UPDATED } from "./update.ts";

const DAY = 24 * 60 * 60_000;

it.effect("updates once a week, and counts only an update that worked", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const stamp = path.join(yield* fs.makeTempDirectoryScoped(), "updated");
    let runs = 0;
    let online = false;
    const update = keepUpdated(
      fs,
      stamp,
      Effect.suspend(() => {
        runs++;
        return online ? Effect.void : Effect.fail("no internet");
      }),
    );
    yield* TestClock.setTime(100 * DAY);
    // It says so and leaves the computer to start; the next start tries again.
    assert.equal(yield* update, NOT_UPDATED);
    online = true;
    assert.isNull(yield* update);
    assert.equal(runs, 2);
    yield* TestClock.adjust(6 * DAY);
    assert.isNull(yield* update);
    assert.equal(runs, 2);
    yield* TestClock.adjust(DAY);
    assert.isNull(yield* update);
    assert.equal(runs, 3);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
