import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { scenario } from "../../../testkit/JocaGithubScenario.ts";

it.effect("an agent sends a work branch and the main one without asking", () =>
  scenario(({ git, commit, sync, onGithub, notices }) =>
    Effect.gen(function* () {
      const work = yield* commit("work");
      assert.strictEqual(yield* sync("push", "work"), "done");
      assert.strictEqual(yield* onGithub("refs/heads/work"), work);

      yield* git("checkout", "-q", "main");
      assert.strictEqual(yield* sync("merge", "main", { sourceRef: "work" }), "done");
      assert.strictEqual(yield* sync("push", "main"), "done");
      assert.strictEqual(yield* onGithub("refs/heads/main"), work);
      assert.lengthOf(yield* notices, 0);
    }),
  ),
);

it.effect("an agent publishes and deletes on GitHub without asking", () =>
  scenario(({ git, commit, sync, onGithub, notices }) =>
    Effect.gen(function* () {
      const version = yield* commit("work");
      yield* sync("push", "work");
      yield* git("tag", "v1");
      assert.strictEqual(yield* sync("publish", "v1"), "done");
      assert.strictEqual(yield* onGithub("refs/tags/v1"), version);
      assert.strictEqual(yield* sync("delete", "work"), "done");
      assert.strictEqual(yield* onGithub("refs/heads/work"), "");
      assert.lengthOf(yield* notices, 0);
    }),
  ),
);
