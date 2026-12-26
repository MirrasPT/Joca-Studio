import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import { projectId, REMOTE, scenario, threadId } from "../../../testkit/JocaGithubScenario.ts";
import * as GitVcsDriver from "../../vcs/GitVcsDriver.ts";
import type { PeerRequest } from "./pares.ts";
import { regraDosEnvios } from "./regraRegisto.ts";

const T3_ORIGINAL = "https://github.com/pingdotgg/t3code.git";

it.effect(
  "the project's list adds to the usual main branches, and only taking one out frees it",
  () =>
    scenario(({ git, sync, choose }) =>
      Effect.gen(function* () {
        yield* git("branch", "production", "main");
        assert.strictEqual(yield* sync("push", "production"), "done");
        yield* choose({ protect: ["production"], release: [] });
        assert.strictEqual(yield* sync("push", "main"), "needs-approval");
        assert.strictEqual(yield* sync("push", "Production"), "needs-approval");
        yield* choose({ protect: ["production"], release: ["main"] });
        assert.strictEqual(yield* sync("push", "main"), "done");
      }),
    ),
);

it.effect("an agent may protect a branch, and that goes with the repository", () =>
  scenario(({ sync, joca }) =>
    Effect.gen(function* () {
      assert.strictEqual(yield* sync("protect", "work"), "done");
      assert.strictEqual(yield* sync("push", "work"), "needs-approval");
      const { protectedBranches, repositoryKey } = yield* joca.status(projectId);
      assert.strictEqual(repositoryKey, "github.com/dev/app");
      assert.include(protectedBranches, "work");
    }),
  ),
);

it.effect("the branch the destination calls the main one is one, by its full name", () =>
  scenario(
    ({ git, sync, terminal }) =>
      Effect.gen(function* () {
        assert.strictEqual(yield* git("branch", "--list", "origin/*"), "");
        yield* git("remote", "set-head", "origin", "Prod/Fase-3");
        // With this one here, Git's short name for the remote one grows a prefix.
        yield* git("branch", "origin/Prod/Fase-3");
        assert.strictEqual(yield* sync("push", "Prod/Fase-3"), "needs-approval");
        assert.strictEqual(yield* terminal("git push origin work:Prod/Fase-3"), "Pedir");
        assert.strictEqual(yield* sync("push", "work"), "done");
      }),
    { main: "Prod/Fase-3" },
  ),
);

const unknownMain = (now: string, expected: string) =>
  scenario(
    ({ base, git, sync }) =>
      Effect.gen(function* () {
        yield* git("checkout", "-q", "-b", "fresh");
        // Nobody there says which branch is the main one any more.
        yield* git(
          "--git-dir",
          `${base}/github/dev/app.git`,
          "update-ref",
          "--no-deref",
          "HEAD",
          "HEAD",
        );
        assert.strictEqual(yield* sync("push", "fresh"), expected);
      }),
    { now },
  );
it.effect(
  "when nobody says which branch is the main one, a branch made in this chat still goes",
  () => unknownMain("2020-01-01T00:00:00.000Z", "done"),
);
it.effect("when nobody says which branch is the main one, an older branch asks", () =>
  unknownMain("2099-01-01T00:00:00.000Z", "needs-approval"),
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

it.effect("several addresses ask, by name, before anything goes to any of them", () =>
  scenario(({ git, commit, sync, another, decide, onGithub, notices }) =>
    Effect.gen(function* () {
      const other = yield* another("dev/other.git");
      yield* git("remote", "set-url", "--add", "--push", "origin", REMOTE);
      yield* git("remote", "set-url", "--add", "--push", "origin", other);
      const version = yield* commit("work");
      assert.strictEqual(yield* sync("push", "work"), "needs-approval");
      assert.include((yield* notices)[0]?.body, "github.com/dev/other");
      assert.strictEqual(yield* onGithub("refs/heads/work"), "");
      yield* decide("approve");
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

it.effect.each([{ visibility: "public" }, { visibility: "unknown" }] as const)(
  "a work branch asks when the repository is $visibility",
  ({ visibility }) =>
    scenario(
      ({ sync, onGithub }) =>
        Effect.gen(function* () {
          assert.strictEqual(yield* sync("push", "work"), "needs-approval");
          assert.strictEqual(yield* onGithub("refs/heads/work"), "");
        }),
      { visibility },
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

      assert.isDefined((yield* joca.answerPeer({ repository, send: "main" })).refused);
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

it.effect("a pull request's push goes only where, and with what, was checked", () =>
  scenario(({ base, folder, git, commit, choose, driver, notices }) =>
    Effect.gen(function* () {
      const ask = (head: string | undefined) =>
        regraDosEnvios()!.autorizarPullRequest({
          threadId,
          projectId,
          folder,
          head,
          base: "main",
          title: "Title",
          private: false,
        });
      yield* choose({ protect: ["Prod/Fase-3"], release: [] });
      yield* git("branch", "origin/Prod/Fase-3");
      assert.property(yield* ask("origin/Prod/Fase-3"), "recusa");
      assert.include((yield* notices)[0]?.body, "«Prod/Fase-3»");

      const checked = yield* ask(undefined);
      assert("pino" in checked);
      assert.strictEqual(checked.pino.ref, "refs/heads/work");
      yield* commit("after the check");
      const push = driver
        .execute({
          operation: "test",
          cwd: folder,
          args: ["push", "--", "origin", "work:refs/heads/work"],
          pushes: true,
        })
        .pipe(Effect.provideService(GitVcsDriver.PinnedPush, checked.pino));
      yield* push;
      assert.strictEqual(
        (yield* git("ls-remote", "origin", "refs/heads/work")).split("\t")[0],
        checked.pino.commit,
      );
      yield* git("remote", "set-url", "origin", `${base}/github/dev/app.git`);
      assert.include((yield* Effect.flip(push)).detail, "changed after it was checked");
    }),
  ),
);

const openPullRequest = (folder: string, title = "Title") =>
  regraDosEnvios()!.autorizarPullRequest({
    threadId,
    projectId,
    folder,
    head: undefined,
    base: "main",
    title,
    private: false,
  });

it.effect("a pull request that opens in another repository asks, though its branch may go", () =>
  scenario(({ folder, git, commit, another, notices, decide, provider, opened, write }) =>
    Effect.gen(function* () {
      yield* git("remote", "add", "upstream", "https://github.com/empresa/app.git");
      yield* git("remote", "add", "copy", yield* another("dev/copy.git"));
      yield* git("config", "remote.pushDefault", "copy");
      yield* commit("work");
      yield* git("config", "remote.upstream.gh-resolved", "base");
      assert.property(yield* openPullRequest(folder), "recusa");
      assert.include((yield* notices)[0]?.body, "empresa/app");

      // The yes was for that repository: another one, before or while it opens, needs another.
      yield* decide("approve");
      yield* git("config", "--unset", "remote.upstream.gh-resolved");
      yield* git("config", "remote.origin.gh-resolved", "base");
      assert.property(yield* openPullRequest(folder), "recusa");
      yield* decide("approve");
      const checked = yield* openPullRequest(folder);
      assert("pino" in checked);
      yield* git("config", "--unset", "remote.origin.gh-resolved");
      yield* git("config", "remote.upstream.gh-resolved", "base");
      const bodyFile = `${folder}/body.md`;
      yield* write(bodyFile, "Body");
      const open = provider.createChangeRequest({
        cwd: folder,
        baseRefName: "main",
        headSelector: "dev:work",
        title: "Title",
        bodyFile,
        repository: checked.repositorio ?? "",
      });
      assert.include((yield* Effect.flip(open)).detail, "changed");
      yield* git("config", "--unset", "remote.upstream.gh-resolved");
      yield* git("config", "remote.origin.gh-resolved", "base");
      yield* open;
      assert.deepStrictEqual(opened, ["/repos/dev/app/pulls"]);
    }),
  ),
);

it.effect("no push takes a version tag or a submodule along", () =>
  scenario(({ base, folder, git, gitIn, commit, driver, onGithub, another }) =>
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
      const checked = yield* openPullRequest(folder);
      assert("pino" in checked);
      const push = driver.execute({
        operation: "test",
        cwd: folder,
        args: ["push", "--", "origin", "work:refs/heads/work"],
        pushes: true,
      });
      yield* push.pipe(Effect.provideService(GitVcsDriver.PinnedPush, checked.pino));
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

it.effect("a branch only brought here is not one made in this chat", () =>
  scenario(
    ({ base, git, commit, sync, onGithub }) =>
      Effect.gen(function* () {
        yield* git("push", "-q", "origin", "main:prod");
        yield* git("fetch", "-q", "origin");
        const bare = `${base}/github/dev/app.git`;
        yield* git("--git-dir", bare, "update-ref", "--no-deref", "HEAD", "HEAD");
        yield* git("checkout", "-q", "prod");
        const version = yield* commit("for prod");
        assert.strictEqual(yield* sync("push", "prod"), "needs-approval");
        assert.notStrictEqual(yield* onGithub("refs/heads/prod"), version);

        // One this app made there keeps going, also with more versions.
        yield* git("checkout", "-q", "-b", "fresh");
        assert.strictEqual(yield* sync("push", "fresh"), "done");
        const more = yield* commit("more");
        assert.strictEqual(yield* sync("push", "fresh"), "done");
        assert.strictEqual(yield* onGithub("refs/heads/fresh"), more);
      }),
    { now: "2020-01-01T00:00:00.000Z" },
  ),
);

it.effect("a main branch here is not sent by asking another machine to", () => {
  const asked: Array<PeerRequest> = [];
  return scenario(
    ({ git, sync, choose, joca }) =>
      Effect.gen(function* () {
        yield* choose({ protect: ["production"], release: [] });
        yield* git("push", "-q", "origin", "work:production", "work:theirs");
        assert.include(yield* sync("pull", "production", { machine: "Mac" }), "main branch");
        assert.deepStrictEqual(asked, []);
        assert.strictEqual(yield* sync("pull", "theirs", { machine: "Mac" }), "done");
        assert.include(asked[0]?.protect ?? [], "production");
        const repository = "github.com/dev/app";
        const answer = yield* joca.answerPeer({ repository, send: "work", protect: ["work"] });
        assert.isDefined(answer.refused);
      }),
    {
      machine: (request) =>
        Effect.sync(() => {
          asked.push(request);
          return { unsent: [], changedFiles: 0, files: [] };
        }),
    },
  );
});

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

const joinsItself = [{ number: 12, base: { ref: "main" }, auto_merge: { merge_method: "merge" } }];
it.effect.each([
  { pulls: joinsItself, says: "«main»" },
  { pulls: "no answer" as const, says: "se sabe" },
])("more work for a branch that joins by itself asks ($says)", ({ pulls, says }) =>
  scenario(
    ({ commit, sync, notices, onGithub }) =>
      Effect.gen(function* () {
        // Not there yet, so nothing can be waiting for it.
        const first = yield* commit("one");
        assert.strictEqual(yield* sync("push", "work"), "done");
        yield* commit("two");
        assert.strictEqual(yield* sync("push", "work"), "needs-approval");
        assert.include((yield* notices)[0]?.body, says);
        assert.strictEqual(yield* onGithub("refs/heads/work"), first);
      }),
    { pulls },
  ),
);

it.effect("a pull request that joins by itself in a third repository asks too", () =>
  scenario(
    ({ git, commit, sync, notices }) =>
      Effect.gen(function* () {
        // The folder's own choice is the copy, so nothing else points at the company's repository.
        yield* git("remote", "add", "upstream", "https://github.com/empresa/app.git");
        yield* git("config", "remote.origin.gh-resolved", "base");
        yield* git("remote", "set-url", "--push", "upstream", "DISABLED");
        yield* commit("one");
        assert.strictEqual(yield* sync("push", "work"), "done");
        yield* commit("two");
        assert.strictEqual(yield* sync("push", "work"), "needs-approval");
        assert.include((yield* notices)[0]?.body, "#12 de empresa/app");
      }),
    { pulls: (repository) => (repository === "empresa/app" ? joinsItself : []) },
  ),
);

it.effect(
  "pull requests nobody can read ask once per branch and chat, and hide no other reason",
  () => {
    let pulls: "no answer" | typeof joinsItself = "no answer";
    return scenario(
      ({ folder, git, commit, sync, decide, notices, joca, restarted }) =>
        Effect.gen(function* () {
          yield* commit("one");
          assert.strictEqual(yield* sync("push", "work"), "done");
          yield* commit("two");
          assert.strictEqual(yield* sync("push", "work"), "needs-approval");
          assert.include((yield* notices)[0]?.body, "ligar a conta do GitHub nas Definições");
          // A no keeps nothing.
          yield* decide("decline");
          assert.strictEqual(yield* sync("push", "work"), "needs-approval");
          yield* decide("approve");
          assert.strictEqual(yield* sync("push", "work"), "done");
          yield* commit("three");
          assert.strictEqual(yield* sync("push", "work"), "done");
          yield* commit("four");
          assert.property(yield* openPullRequest(folder), "pino");
          assert.strictEqual(yield* sync("push", "work", { joca: yield* restarted }), "done");

          yield* commit("five");
          const other = yield* joca.sync(
            { projectId, operation: "push", ref: "work", requestId: "other chat" },
            { threadId: ThreadId.make("thread:other"), folder: null, runtimeMode: "full-access" },
          );
          assert.strictEqual(other.state, "needs-approval");
          yield* git("push", "-q", "origin", "work:second");
          yield* git("branch", "second");
          assert.strictEqual(yield* sync("push", "second"), "needs-approval");

          pulls = joinsItself;
          assert.strictEqual(yield* sync("push", "work"), "needs-approval");
          assert.isTrue((yield* notices).some(({ body }) => body.includes("«main»")));
        }),
      { pulls: () => pulls },
    );
  },
);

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

it.effect("a long title never hides why the owner is asked", () =>
  scenario(
    ({ folder, git, commit, notices }) =>
      Effect.gen(function* () {
        yield* git("checkout", "-q", "-b", `feat/${"x".repeat(200)}`);
        yield* commit("work");
        yield* openPullRequest(folder, "Reorganizar o carregamento das páginas ".repeat(6).trim());
        const body = (yield* notices)[0]?.body ?? "";
        assert.include(body, "is public: anyone sees");
        assert.isBelow(body.indexOf("public"), body.indexOf("Reorganizar"));
      }),
    { visibility: "public" },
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
      const checked = yield* openPullRequest(folder);
      assert("pino" in checked);
      yield* git("push", "-q", "-u", "origin", "work");
      yield* checked.enviado;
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
