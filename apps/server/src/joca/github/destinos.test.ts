import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import { projectId, REMOTE, scenario, threadId } from "../../../testkit/JocaGithubScenario.ts";
import * as GitVcsDriver from "../../vcs/GitVcsDriver.ts";
import { anotarEnvio } from "./enviosRegisto.ts";
import type { PeerRequest } from "./pares.ts";

const T3_ORIGINAL = "https://github.com/pingdotgg/t3code.git";

it.effect(
  "the main branches told to agents are GitHub's own, with what the person added and took out",
  () =>
    scenario(
      ({ git, choose, joca }) =>
        Effect.gen(function* () {
          const told = Effect.map(joca.status(projectId), (status) => status.protectedBranches);
          yield* git("remote", "set-head", "origin", "Prod/Fase-3");
          // With this one here, Git's short name for the remote one grows a prefix.
          yield* git("branch", "origin/Prod/Fase-3");
          assert.sameMembers([...(yield* told)], ["main", "master", "Prod/Fase-3"]);
          yield* choose({ protect: ["production"], release: ["main"] });
          assert.sameMembers([...(yield* told)], ["master", "Prod/Fase-3", "production"]);
        }),
      { main: "Prod/Fase-3" },
    ),
);

it.effect("a conflict the person is resolving survives another join and an update", () =>
  scenario(({ folder, git, commit, sync, read, write }) =>
    Effect.gen(function* () {
      const file = `${folder}/page.txt`;
      const version = Effect.fnUntraced(function* (branch: string, text: string) {
        yield* git("checkout", "-q", branch);
        yield* write(file, text);
        yield* git("add", "page.txt");
        yield* commit(text);
      });
      yield* git("branch", "other");
      yield* git("branch", "third");
      yield* version("third", "third");
      yield* version("other", "other");
      yield* version("work", "work");
      yield* sync("push", "work");
      assert.include(
        yield* sync("merge", "work", { sourceRef: "other" }),
        "The folder is as it was.",
      );
      assert.strictEqual(yield* read(file), "work");
      assert.strictEqual(yield* git("status", "--porcelain"), "");

      yield* git("merge", "other").pipe(Effect.catchDefect(() => Effect.void));
      yield* write(file, "by hand");
      yield* git("add", "page.txt");
      for (const outcome of [
        yield* sync("merge", "work", { sourceRef: "third" }),
        yield* sync("pull", "work"),
      ]) {
        assert.include(outcome, "still to finish");
      }
      assert.strictEqual(yield* read(file), "by hand");
      assert.notStrictEqual(yield* git("rev-parse", "MERGE_HEAD"), "");
    }),
  ),
);

it.effect("a project with several addresses is sent to all of them", () =>
  scenario(({ git, commit, sync, another, onGithub }) =>
    Effect.gen(function* () {
      const other = yield* another("dev/other.git");
      yield* git("remote", "set-url", "--add", "--push", "origin", REMOTE);
      yield* git("remote", "set-url", "--add", "--push", "origin", other);
      const version = yield* commit("work");
      assert.strictEqual(yield* sync("push", "work"), "done");
      assert.strictEqual(yield* onGithub("refs/heads/work"), version);
      assert.strictEqual(yield* onGithub("refs/heads/work", "dev/other.git"), version);
    }),
  ),
);

it.effect("nothing goes to the original T3 Code, by any way out", () =>
  scenario(({ folder, git, sync, driver }) =>
    Effect.gen(function* () {
      yield* git("remote", "set-url", "--add", "--push", "origin", REMOTE);
      yield* git("remote", "set-url", "--add", "--push", "origin", T3_ORIGINAL);
      assert.include(yield* sync("push", "work"), "original T3 Code");
      const direct = yield* Effect.flip(
        driver.execute({
          operation: "test",
          cwd: folder,
          args: ["push", "--", "origin", "work"],
          pushes: true,
        }),
      );
      assert.include(direct.detail, "original T3 Code");
    }),
  ),
);

it.effect("a remote whose name reads as an option is not used", () =>
  scenario(({ git, sync }) =>
    Effect.gen(function* () {
      yield* git("remote", "remove", "origin");
      yield* git("config", "remote.--dry-run.url", REMOTE);
      assert.include(yield* sync("push", "work"), "not on GitHub");
    }),
  ),
);

it.effect("updating a branch never takes a tag with its name", () =>
  scenario(({ git, commit, sync }) =>
    Effect.gen(function* () {
      const before = yield* git("rev-parse", "HEAD");
      yield* git("branch", "stable");
      yield* commit("ahead");
      yield* git("tag", "stable");
      yield* git("push", "-q", "origin", "refs/tags/stable");
      yield* git("checkout", "-q", "refs/heads/stable", "-B", "stable");
      assert.include(yield* sync("pull", "stable"), "does not exist on GitHub");
      assert.strictEqual(yield* git("rev-parse", "HEAD"), before);
    }),
  ),
);

it.effect("the project's own check runs before a send and never sees the account's key", () =>
  scenario(({ base, commit, sync, account, read, hook, onGithub }) =>
    Effect.gen(function* () {
      yield* account.save("invented-marker");
      // Only the marker's own line: a failure must not print the environment of who runs this.
      const look = `{ env | grep invented-marker; cat; } > "${base}/seen"`;
      yield* hook(`${look}\nexit 0`);
      const version = yield* commit("work");
      assert.strictEqual(yield* sync("push", "work"), "done");
      const seen = yield* read(`${base}/seen`);
      assert.include(seen, `refs/heads/work ${version}`);
      assert.notInclude(seen, "invented-marker");

      yield* hook(`${look}\nexit 1`);
      yield* commit("refused");
      assert.include(yield* sync("push", "work"), "checks");
      assert.strictEqual(yield* onGithub("refs/heads/work"), version);
    }),
  ),
);

it.effect("disconnecting GitHub stops agents, whatever the address", () =>
  scenario(({ git, sync, account, onGithub }) =>
    Effect.gen(function* () {
      yield* account.remove;
      for (const address of [REMOTE, "git@github.com:dev/app.git"]) {
        yield* git("remote", "set-url", "origin", address);
        assert.include(yield* sync("push", "work"), "disconnected");
      }
      assert.strictEqual(yield* onGithub("refs/heads/work"), "");
      yield* git("remote", "set-url", "origin", REMOTE);
      yield* account.save("invented-marker");
      assert.strictEqual(yield* sync("push", "work"), "done");
    }),
  ),
);

it.effect("a project is only said to be sent when GitHub confirms it", () =>
  scenario(({ base, gitIn, sync, joca, write }) =>
    Effect.gen(function* () {
      const first = (yield* joca.overview).projects[0]!;
      assert.deepInclude(first, { sent: "unknown", confirmed: false, checkedAt: null });
      assert.deepInclude(yield* joca.status(projectId), { sent: "never", confirmed: true });
      yield* sync("push", "work");
      assert.deepInclude(yield* joca.status(projectId), { sent: "yes", ahead: 0, behind: 0 });

      yield* gitIn(base, "-c", "init.defaultBranch=x", "init", "-q", "other");
      const other = `${base}/other`;
      yield* gitIn(other, "fetch", "-q", REMOTE, "refs/heads/work");
      yield* gitIn(other, "checkout", "-q", "FETCH_HEAD");
      yield* gitIn(
        other,
        "-c",
        "user.name=Dev",
        "-c",
        "user.email=dev@exemplo.pt",
        "commit",
        "-q",
        "--allow-empty",
        "-m",
        "elsewhere",
      );
      yield* gitIn(other, "push", "-q", REMOTE, "HEAD:refs/heads/work");
      const newer = yield* joca.status(projectId);
      assert.deepInclude(newer, { ahead: 0, behind: 1, confirmed: true, problem: null });

      yield* write(`${base}/github/dev/app.git/HEAD`, "broken");
      const silent = yield* joca.status(projectId);
      assert.deepInclude(silent, { behind: 1, confirmed: false, checkedAt: newer.checkedAt });
      assert.isNotNull(silent.problem);
    }),
  ),
);

it.effect("a request made again after a restart sends the same commits or nothing", () =>
  scenario(({ commit, sync, restarted, onGithub }) =>
    Effect.gen(function* () {
      const first = yield* commit("one");
      const requestId = "same";
      assert.strictEqual(yield* sync("push", "work", { requestId }), "done");
      yield* commit("two");
      const joca = yield* restarted;
      assert.strictEqual(yield* sync("push", "work", { requestId, joca }), "done");
      assert.strictEqual(yield* onGithub("refs/heads/work"), first);
    }),
  ),
);

it.effect("another machine learns what waits here, and may have a work branch sent", () =>
  scenario(({ folder, git, commit, joca, write, onGithub }) =>
    Effect.gen(function* () {
      const repository = "github.com/dev/app";
      yield* write(`${folder}/new.txt`, "new");
      yield* git("add", "new.txt");
      const version = yield* commit("work");
      yield* write(`${folder}/draft.txt`, "draft");
      const seen = yield* joca.answerPeer({ repository });
      assert.deepStrictEqual(seen.unsent, [{ branch: "work", versions: 1 }]);
      assert.sameMembers([...seen.files], ["new.txt", "draft.txt"]);
      assert.deepStrictEqual((yield* joca.answerPeer({ repository: "github.com/x/y" })).files, []);

      assert.isDefined((yield* joca.answerPeer({ repository, send: "missing" })).refused);
      const sent = yield* joca.answerPeer({ repository, send: "work" });
      assert.isUndefined(sent.refused);
      assert.deepStrictEqual(sent.unsent, []);
      assert.strictEqual(yield* onGithub("refs/heads/work"), version);
    }),
  ),
);

it.effect("work waiting on another machine shows here and can be brought", () => {
  const asked: Array<PeerRequest> = [];
  return scenario(
    ({ folder, sync, joca, write, git }) =>
      Effect.gen(function* () {
        yield* write(`${folder}/page.txt`, "here");
        assert.deepStrictEqual((yield* joca.status(projectId)).machines, [
          {
            name: "Mac",
            reached: true,
            unsent: [{ branch: "theirs", versions: 2 }],
            changedFiles: 1,
            sameFiles: ["page.txt"],
          },
        ]);
        yield* git("push", "-q", "origin", "work:theirs");
        assert.strictEqual(yield* sync("pull", "theirs", { machine: "Mac" }), "done");
        assert.strictEqual(asked.at(-1)?.send, "theirs");
        assert.strictEqual(
          yield* git("rev-parse", "refs/heads/theirs"),
          yield* git("rev-parse", "work"),
        );
      }),
    {
      machine: (request) =>
        Effect.sync(() => {
          asked.push(request);
          return {
            unsent: [{ branch: "theirs", versions: 2 }],
            changedFiles: 1,
            files: ["page.txt", "other.txt"],
          };
        }),
    },
  );
});

it.effect("a push goes only where, and with what, was read before it", () =>
  scenario(({ base, folder, git, commit, driver, onGithub }) =>
    Effect.gen(function* () {
      const read = yield* commit("work");
      yield* commit("after it was read");
      const push = driver
        .execute({
          operation: "test",
          cwd: folder,
          args: ["push", "--", "origin", "work:refs/heads/work"],
          pushes: true,
        })
        .pipe(
          Effect.provideService(GitVcsDriver.PinnedPush, {
            commit: read,
            ref: "refs/heads/work",
            urls: [REMOTE],
          }),
        );
      yield* push;
      assert.strictEqual(yield* onGithub("refs/heads/work"), read);
      yield* git("remote", "set-url", "origin", `${base}/github/dev/app.git`);
      assert.include((yield* Effect.flip(push)).detail, "changed after it was checked");
    }),
  ),
);

it.effect("no push takes a version tag or a submodule along", () =>
  scenario(({ base, folder, git, gitIn, commit, driver, onGithub, another, sync }) =>
    Effect.gen(function* () {
      const inner = yield* another("dev/inner.git");
      yield* git("push", "-q", inner, "main");
      const allow = ["-c", "protocol.file.allow=always"];
      yield* git(...allow, "submodule", "--quiet", "add", `${base}/github/dev/inner.git`, "inner");
      yield* gitIn(`${folder}/inner`, "config", "user.name", "Dev");
      yield* gitIn(`${folder}/inner`, "config", "user.email", "dev@exemplo.pt");
      yield* gitIn(`${folder}/inner`, "commit", "-q", "--allow-empty", "-m", "inside");
      yield* git("add", ".");
      yield* commit("work");
      yield* git("tag", "-a", "v9", "-m", "v9");
      yield* git("config", "push.followTags", "true");
      const before = yield* onGithub("refs/heads/main", "dev/inner.git");
      const push = driver.execute({
        operation: "test",
        cwd: folder,
        args: ["push", "--", "origin", "work:refs/heads/work"],
        pushes: true,
      });
      assert.strictEqual(yield* sync("push", "work"), "done");
      assert.strictEqual(yield* onGithub("refs/tags/v9"), "");
      yield* git("push", "-q", "--no-follow-tags", "origin", ":work");
      yield* git("config", "push.recurseSubmodules", "on-demand");
      yield* push;
      assert.strictEqual(yield* onGithub("refs/heads/work"), yield* git("rev-parse", "work"));
      assert.strictEqual(yield* onGithub("refs/tags/v9"), "");
      assert.strictEqual(yield* onGithub("refs/heads/main", "dev/inner.git"), before);
    }),
  ),
);

it.effect("a linked machine still on 1.1.3 that will not send says so, and nothing waits", () =>
  scenario(
    ({ sync }) =>
      Effect.gen(function* () {
        const said = yield* sync("pull", "main", { machine: "Mac" });
        assert.include(said, "Mac did not send it: main is a main branch");
      }),
    {
      machine: () =>
        Effect.succeed({
          unsent: [],
          changedFiles: 0,
          files: [],
          refused: "main is a main branch, so only the person sends it.",
        }),
    },
  ),
);

it.effect("two machines with one name are told apart before either is asked", () => {
  const asked: Array<PeerRequest> = [];
  return scenario(
    ({ git, sync, joca }) =>
      Effect.gen(function* () {
        yield* git("push", "-q", "origin", "work:theirs");
        assert.include(yield* sync("pull", "theirs", { machine: "Mac" }), "More than one");
        assert.isFalse(asked.some(({ send }) => send !== undefined));
        const { machines } = yield* joca.status(projectId);
        assert.strictEqual(new Set(machines.map(({ name }) => name)).size, 2);
        assert.strictEqual(yield* sync("pull", "theirs", { machine: machines[1]!.name }), "done");
      }),
    {
      machines: ["Mac", "Mac"],
      machine: (request) =>
        Effect.sync(() => {
          asked.push(request);
          return { unsent: [], changedFiles: 0, files: [] };
        }),
    },
  );
});

it.effect("the same request again says when there is newer work it did not send", () =>
  scenario(({ commit, joca, onGithub }) =>
    Effect.gen(function* () {
      const push = joca.sync(
        { projectId, operation: "push", ref: "work", requestId: "same" },
        { threadId, folder: null, runtimeMode: "full-access" },
      );
      const first = yield* commit("one");
      assert.notInclude((yield* push).detail, "already");
      yield* commit("two");
      const again = yield* push;
      assert.strictEqual(again.state, "done");
      assert.include(again.detail, "already done");
      assert.include(again.detail, "newer versions");
      assert.strictEqual(yield* onGithub("refs/heads/work"), first);
    }),
  ),
);

it.effect("work already on GitHub is not said to wait after its branch is gone there", () =>
  scenario(({ folder, git, commit, joca, sync, write }) =>
    Effect.gen(function* () {
      const waiting = joca
        .answerPeer({ repository: "github.com/dev/app" })
        .pipe(Effect.map(({ unsent }) => unsent.map(({ branch }) => branch)));
      yield* write(`${folder}/new.txt`, "new");
      yield* git("add", ".");
      yield* commit("work");
      yield* sync("push", "work");
      yield* git("branch", "tracked");
      yield* git("push", "-q", "-u", "origin", "tracked");
      yield* git("push", "-q", "origin", ":work", ":tracked");
      yield* git("fetch", "-q", "--prune", "origin");
      assert.deepStrictEqual(yield* waiting, []);
      yield* commit("never sent");
      assert.deepStrictEqual(yield* waiting, ["work"]);
    }),
  ),
);

it.effect("new work on a branch whose pull request was joined is said to wait", () =>
  scenario(({ folder, git, commit, joca, write }) =>
    Effect.gen(function* () {
      const waiting = joca
        .answerPeer({ repository: "github.com/dev/app" })
        .pipe(Effect.map(({ unsent }) => unsent));
      yield* write(`${folder}/new.txt`, "new");
      yield* git("add", ".");
      yield* commit("work");
      yield* git("push", "-q", "-u", "origin", "work");
      yield* anotarEnvio()!({ folder, head: undefined });
      yield* git("push", "-q", "origin", ":work");
      yield* git("fetch", "-q", "--prune", "origin");
      const track = yield* git("for-each-ref", "--format=%(upstream:track)", "refs/heads/work");
      assert.strictEqual(track, "[gone]");
      assert.deepStrictEqual(yield* waiting, []);
      yield* commit("two");
      yield* commit("three");
      assert.deepStrictEqual(yield* waiting, [{ branch: "work", versions: 2 }]);
    }),
  ),
);

it.effect("a damaged record of what was sent is put aside and another begun", () =>
  scenario(({ git, commit, joca, read, stateDir, sync, write }) =>
    Effect.gen(function* () {
      const file = `${stateDir}/joca-github-sent.json`;
      yield* write(file, "[{broken");
      yield* git("checkout", "-q", "-b", "fresh");
      yield* commit("one");
      assert.strictEqual(yield* sync("push", "fresh"), "done");
      yield* git("push", "-q", "origin", ":fresh");
      const { unsent } = yield* joca.answerPeer({ repository: "github.com/dev/app" });
      assert.deepStrictEqual(unsent, []);
      const fileSystem = yield* FileSystem.FileSystem;
      const [aside] = (yield* fileSystem.readDirectory(stateDir)).filter((name) =>
        name.includes("damaged"),
      );
      assert.strictEqual(yield* read(`${stateDir}/${aside}`), "[{broken");
      assert.notInclude(yield* read(file), "broken");
    }).pipe(Effect.provide(NodeServices.layer)),
  ),
);

it.effect("a Git the driver starts on its own reaches folders and nothing else", () =>
  scenario(({ base, folder, git, commit, driver }) =>
    Effect.gen(function* () {
      const reached = `${base}/reached`;
      yield* git("config", "protocol.ext.allow", "always");
      yield* git("remote", "set-url", "origin", `ext::touch ${reached}`);
      yield* commit("work");
      yield* Effect.flip(driver.pushCurrentBranch(folder, "work"));
      const fileSystem = yield* FileSystem.FileSystem;
      assert.isFalse(yield* fileSystem.exists(reached));
    }).pipe(Effect.provide(NodeServices.layer)),
  ),
);

it.effect("what was sent is not denied when its record cannot be saved", () =>
  scenario(({ commit, hook, sync, stateDir, onGithub }) =>
    Effect.gen(function* () {
      const file = `${stateDir.replaceAll("\\", "/")}/joca-github-requests.json`;
      yield* hook(`rm -f "${file}" && mkdir "${file}"`);
      const version = yield* commit("work");
      assert.strictEqual(yield* sync("push", "work"), "done");
      assert.strictEqual(yield* onGithub("refs/heads/work"), version);
    }),
  ),
);
