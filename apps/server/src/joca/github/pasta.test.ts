import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import * as FileSystem from "effect/FileSystem";

import { scenario } from "../../../testkit/JocaGithubScenario.ts";
import { type Git, NO_SIGN_IN, prepareSync, readRemote } from "./repositorio.ts";

type World = Parameters<Parameters<typeof scenario>[0]>[0];

/** `other`, also on GitHub as `work`, changes `page.txt` and `path`, which may become a submodule; `work` here only has the base. */
const twoBranches = Effect.fnUntraced(function* (
  { folder, git, commit, write }: World,
  path: string,
  kept: boolean,
  submodule = false,
) {
  yield* write(`${folder}/page.txt`, "base\n");
  if (kept) yield* write(`${folder}/${path}`, "base\n");
  yield* git("add", ".");
  yield* commit("base");
  yield* git("checkout", "-q", "-b", "other");
  if (!submodule) yield* write(`${folder}/${path}`, "theirs\n");
  yield* write(`${folder}/page.txt`, "theirs\n");
  yield* git("add", "-f", ".");
  if (submodule) {
    const inside = yield* git("rev-parse", "HEAD");
    if (kept) yield* git("rm", "-q", path);
    yield* git("update-index", "--add", "--cacheinfo", `160000,${inside},${path}`);
  }
  yield* commit("theirs");
  yield* git("push", "-q", "origin", "other:work");
  yield* git("checkout", "-q", "work");
});

/** The same refusal for an update, a join and a join that would conflict, with the folder untouched. */
const refusesEverywhere = Effect.fnUntraced(function* (world: World, names: string) {
  const { folder, git, read, sync, write } = world;
  const look = Effect.all([git("rev-parse", "HEAD"), git("status", "--porcelain")]);
  const check = Effect.fnUntraced(function* (operation: "pull" | "merge") {
    const before = yield* look;
    const said = yield* sync(
      operation,
      "work",
      operation === "merge" ? { sourceRef: "other" } : {},
    );
    assert.deepStrictEqual(yield* look, before);
    return said;
  });
  assert.include(yield* check("pull"), names);
  assert.include(yield* check("merge"), names);
  yield* write(`${folder}/page.txt`, "mine\n");
  yield* git("commit", "-q", "-m", "mine", "page.txt");
  assert.include(yield* check("merge"), "The folder is as it was.");
  assert.strictEqual(yield* read(`${folder}/page.txt`), "mine\n");
});

it.effect("an ignored file is never written over, and the answer names it", () =>
  scenario((world) =>
    Effect.gen(function* () {
      const { folder, git, read, write } = world;
      yield* twoBranches(world, ".env", false);
      yield* write(`${folder}/.git/info/exclude`, ".env\n");
      yield* write(`${folder}/.env`, "the person's");
      assert.strictEqual(yield* git("status", "--porcelain"), "");
      yield* refusesEverywhere(world, ".env");
      assert.strictEqual(yield* read(`${folder}/.env`), "the person's");
    }),
  ),
);

it.effect.each([["--assume-unchanged"], ["--skip-worktree"]])(
  "a change hidden with %s is never undone",
  ([mark]) =>
    scenario((world) =>
      Effect.gen(function* () {
        const { folder, git, read, write } = world;
        yield* twoBranches(world, "config.txt", true);
        yield* git("update-index", mark!, "config.txt");
        yield* write(`${folder}/config.txt`, "the person's");
        yield* refusesEverywhere(world, "config.txt");
        assert.strictEqual(yield* read(`${folder}/config.txt`), "the person's");
      }),
    ),
);

it.effect.each([
  { mine: "data/notes", theirs: "data", why: "a file in place of an ignored folder" },
  { mine: "data/a/notes", theirs: "data/a/notes", why: "a file inside an ignored folder" },
  { mine: "data", theirs: "data/notes", why: "a folder in place of an ignored file" },
  { mine: "Data/Notes", theirs: "data/notes", why: "one file on macOS and Windows" },
])("what is ignored stays when the other side has $why", ({ mine, theirs }) =>
  scenario((world) =>
    Effect.gen(function* () {
      const { folder, read, write } = world;
      yield* twoBranches(world, theirs, false);
      yield* write(`${folder}/.git/info/exclude`, "/data\n/Data\n");
      yield* write(`${folder}/${mine}`, "the person's");
      yield* refusesEverywhere(world, mine.split("/")[0]!);
      assert.strictEqual(yield* read(`${folder}/${mine}`), "the person's");
    }),
  ),
);

it.effect.each([
  { mine: "vendor", theirs: "vendor", why: "in place of an ignored file" },
  { mine: "libs", theirs: "libs/foo", why: "under an ignored file" },
  { mine: "data/foo", theirs: "data/foo", why: "in place of a file in an ignored folder" },
])("what is ignored stays when a submodule arrives $why", ({ mine, theirs }) =>
  scenario((world) =>
    Effect.gen(function* () {
      const { folder, git, read, write } = world;
      yield* twoBranches(world, theirs, false, true);
      yield* write(`${folder}/.git/info/exclude`, "/vendor\n/libs\n/data\n");
      yield* write(`${folder}/${mine}`, "the person's");
      assert.strictEqual(yield* git("status", "--porcelain"), "");
      yield* refusesEverywhere(world, mine);
      assert.strictEqual(yield* read(`${folder}/${mine}`), "the person's");
    }),
  ),
);

it.effect("a hidden change is never undone by a submodule in its place", () =>
  scenario((world) =>
    Effect.gen(function* () {
      const { folder, git, read, write } = world;
      yield* twoBranches(world, "config", true, true);
      yield* git("update-index", "--assume-unchanged", "config");
      yield* write(`${folder}/config`, "the person's");
      yield* refusesEverywhere(world, "config");
      assert.strictEqual(yield* read(`${folder}/config`), "the person's");
    }),
  ),
);

it.effect("a folder already where a submodule arrives stays as it is", () =>
  scenario((world) =>
    Effect.gen(function* () {
      const { folder, git, read, sync, write } = world;
      yield* twoBranches(world, "vendor", false, true);
      yield* write(`${folder}/.git/info/exclude`, "/vendor\n");
      yield* write(`${folder}/vendor/notes`, "the person's");
      assert.strictEqual(yield* sync("pull", "work"), "done");
      yield* git("reset", "-q", "--hard", "HEAD~1");
      yield* write(`${folder}/vendor/notes`, "the person's");
      assert.strictEqual(yield* sync("merge", "work", { sourceRef: "other" }), "done");
      assert.strictEqual(yield* read(`${folder}/vendor/notes`), "the person's");
    }),
  ),
);

/** Joins `other` into `work` over `git`, and gives back why it was refused. */
const joinOver = Effect.fnUntraced(function* (git: Git, folder: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  const destination = yield* readRemote(git, folder);
  assert(destination !== null);
  const { run } = yield* prepareSync(
    git,
    fileSystem,
    { operation: "merge", ref: "work", sourceRef: "other" },
    { cwd: folder, destination, signIn: NO_SIGN_IN },
  );
  return (yield* Effect.flip(run)).detail;
});

it.effect("a file that appears while the folder is being looked at is not written over", () =>
  scenario((world) =>
    Effect.gen(function* () {
      const { driver, folder, read, write } = world;
      yield* twoBranches(world, ".env", false);
      yield* write(`${folder}/.git/info/exclude`, ".env\n");
      const said = yield* joinOver(
        {
          ...driver,
          execute: (input) =>
            input.operation === "joca.github.picture"
              ? write(`${folder}/.env`, "the person's").pipe(Effect.andThen(driver.execute(input)))
              : driver.execute(input),
        },
        folder,
      );
      assert.include(said, ".env");
      assert.strictEqual(yield* read(`${folder}/.env`), "the person's");
    }).pipe(Effect.provide(NodeServices.layer)),
  ),
);

it.effect("only an older Git is said to be one", () =>
  scenario((world) =>
    Effect.gen(function* () {
      const { commit, driver, folder, git } = world;
      yield* git("checkout", "-q", "--orphan", "other");
      yield* commit("another history");
      yield* git("checkout", "-q", "work");
      const said = yield* joinOver(driver, folder);
      assert.include(said, "unrelated histories");
      assert.notInclude(said, "2.38");
      const older = yield* joinOver(
        {
          ...driver,
          // How a Git before 2.38 answers an option it does not know.
          execute: (input) =>
            driver.execute(
              input.operation === "joca.github.preview"
                ? { ...input, args: ["merge-tree", "--not-an-option"] }
                : input,
            ),
        },
        folder,
      );
      assert.include(older, "2.38");
    }).pipe(Effect.provide(NodeServices.layer)),
  ),
);

it.effect("ignored files somewhere else are in nobody's way", () =>
  scenario((world) =>
    Effect.gen(function* () {
      const { folder, git, read, sync, write } = world;
      yield* twoBranches(world, "new.txt", false);
      yield* write(`${folder}/.git/info/exclude`, ".env\n/data\n");
      yield* write(`${folder}/data/notes`, "the person's");
      yield* write(`${folder}/.env`, "the person's");
      assert.strictEqual(yield* sync("pull", "work"), "done");
      yield* git("reset", "-q", "--hard", "HEAD~1");
      assert.strictEqual(yield* sync("merge", "work", { sourceRef: "other" }), "done");
      assert.strictEqual(yield* read(`${folder}/new.txt`), "theirs\n");
      assert.strictEqual(yield* read(`${folder}/.env`), "the person's");
    }),
  ),
);

it.effect("an update never puts the person's changes aside to conflict with them", () =>
  scenario((world) =>
    Effect.gen(function* () {
      const { folder, git, read, sync, write } = world;
      yield* twoBranches(world, "new.txt", false);
      yield* git("config", "merge.autoStash", "true");
      yield* write(`${folder}/page.txt`, "the person's\n");
      assert.include(yield* sync("pull", "work"), "The folder is as it was.");
      assert.strictEqual(yield* read(`${folder}/page.txt`), "the person's\n");
      assert.strictEqual(yield* git("stash", "list"), "");
    }),
  ),
);
