import { JocaGitBranch, JocaGithubError, type JocaGithubOperation } from "@t3tools/contracts";
import { normalizeGitRemoteUrl } from "@t3tools/shared/git";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import * as GitVcsDriver from "../../vcs/GitVcsDriver.ts";
import { JOCA_T3_ORIGINAL_WRITE_REFUSAL, jocaIsT3Original } from "../t3Original.ts";

export type Git = Pick<GitVcsDriver.GitVcsDriver["Service"], "execute" | "readCurrentBranch">;
export interface SyncRequest {
  readonly operation: Exclude<typeof JocaGithubOperation.Type, "protect">;
  readonly ref: string;
  readonly sourceRef?: string;
  readonly machine?: string;
}

const isName = Schema.is(JocaGitBranch);
const isObjectId = (value: string) => /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(value);
const GITHUB_REMOTE =
  /^(?:https:\/\/(?:[^@/]+@)?github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/i;

const refuse = (detail: string) => new JocaGithubError({ detail });

export function githubRepository(url: string): string | null {
  return GITHUB_REMOTE.exec(url.trim())?.[1] ?? null;
}

/** Runs Git and gives back its text, or null when it fails: for reads whose failure is an answer. */
export const readGit = (git: Git, cwd: string, args: ReadonlyArray<string>) =>
  git.execute({ operation: "joca.github.read", cwd, args, timeoutMs: 10_000 }).pipe(
    Effect.map(({ stdout }) => stdout.trim()),
    Effect.orElseSucceed(() => null),
  );
const lines = (text: string | null) => (text ?? "").split(/\r?\n/u).filter(Boolean);

/** How Git signs in to one address: options before the command, and what only that Git may see. */
export interface SignIn {
  readonly config: ReadonlyArray<string>;
  readonly env?: NodeJS.ProcessEnv;
}
export const NO_SIGN_IN: SignIn = { config: [] };

/** The app's account, for HTTPS addresses on github.com. */
export const signInWith = (token: string): SignIn => ({
  config: [
    "-c",
    "credential.https://github.com.helper=",
    "-c",
    'credential.https://github.com.helper=!f() { echo username=x-access-token; echo "password=$JOCA_GITHUB_TOKEN"; }; f',
  ],
  env: { JOCA_GITHUB_TOKEN: token, GIT_TERMINAL_PROMPT: "0" },
});

/** Git with the account's key. No hook runs in it: hooks are the project's code and would inherit it. */
const signedGit = (
  git: Git,
  signIn: SignIn,
  input: Parameters<Git["execute"]>[0],
): ReturnType<Git["execute"]> =>
  signIn.env === undefined
    ? git.execute(input)
    : git
        .execute({ ...input, args: [...signIn.config, ...input.args], env: signIn.env })
        .pipe(Effect.provideService(GitVcsDriver.RepositoryHooks, { _tag: "none" }));

export interface Destination {
  /** The remote's name: `origin`, or the only one there is. */
  readonly name: string;
  /** The addresses Git really uses, after `insteadOf` and `pushurl`. They may carry a sign-in. */
  readonly fetch: ReadonlyArray<string>;
  readonly push: ReadonlyArray<string>;
  /** Names the repository on every machine, with no sign-in in it. */
  readonly key: string;
  /** `owner/name`, when what it sends to is on github.com. */
  readonly repository: string | null;
  /** Everywhere it reads from or sends to, when that is not one same place; else empty. */
  readonly addresses: ReadonlyArray<string>;
}

/** Where this folder reads from and sends to, or null without one remote to choose. */
export const readRemote = Effect.fnUntraced(function* (
  git: Git,
  cwd: string,
  only?: string,
): Effect.fn.Return<Destination | null> {
  const names = lines(yield* readGit(git, cwd, ["remote"]));
  const name =
    only ?? (names.includes("origin") ? "origin" : names.length === 1 ? names[0]! : null);
  // Git would read a name such as `--dry-run` as an option.
  if (name === null || name.startsWith("-") || !names.includes(name)) return null;
  const urls = (options: ReadonlyArray<string>) =>
    readGit(git, cwd, ["remote", "get-url", ...options, "--all", "--", name]).pipe(
      Effect.map(lines),
    );
  const fetch = yield* urls([]);
  const push = yield* urls(["--push"]);
  if (fetch.length === 0 || push.length === 0) return null;
  const places = [...new Set([...fetch, ...push].map(normalizeGitRemoteUrl))];
  const key = normalizeGitRemoteUrl(push[0]!);
  return {
    name,
    fetch,
    push,
    key,
    repository: githubRepository(push[0]!),
    addresses: places.length === 1 && push.length === 1 ? [] : places,
  };
});

/** Where to ask what the destination has: the remote by name, or its one other push address. */
export const readsFrom = (destination: Destination): string =>
  destination.push.length === 1 &&
  normalizeGitRemoteUrl(destination.push[0]!) !== normalizeGitRemoteUrl(destination.fetch[0]!)
    ? destination.push[0]!
    : destination.name;

/** The commit `ref` is at there, null when it is not there; fails when nobody answered. */
export const versionThere = (git: Git, cwd: string, signIn: SignIn, at: string, ref: string) =>
  signedGit(git, signIn, {
    operation: "joca.github.version",
    cwd,
    args: ["ls-remote", "--refs", "--", at, ref],
    timeoutMs: 30_000,
  }).pipe(
    Effect.map(({ stdout }) => {
      const found = lines(stdout).find((line) => line.split("\t")[1] === ref);
      return found?.split("\t")[0] ?? null;
    }),
    Effect.mapError((error) => refuse(`GitHub did not answer. ${error.detail}`)),
  );

/** The branch the destination itself calls the main one, by its full name; null when it did not say. */
export const mainThere = (git: Git, cwd: string, signIn: SignIn, at: string) =>
  signedGit(git, signIn, {
    operation: "joca.github.main",
    cwd,
    args: ["ls-remote", "--symref", "--", at, "HEAD"],
    timeoutMs: 15_000,
  }).pipe(
    Effect.map(({ stdout }) => /^ref: refs\/heads\/(\S+)\s+HEAD$/mu.exec(stdout)?.[1] ?? null),
    Effect.orElseSucceed(() => null),
  );

/** Brings the one branch, and nothing that only shares its name, and says which commit came. */
export const bringBranch = Effect.fn("JocaGithub.bringBranch")(function* (
  git: Git,
  cwd: string,
  signIn: SignIn,
  at: string,
  branch: string,
) {
  const ref = `refs/heads/${branch}`;
  const version = yield* versionThere(git, cwd, signIn, at, ref);
  if (version === null) return null;
  const isHere = readGit(git, cwd, ["cat-file", "-t", version]).pipe(
    Effect.map((type) => type === "commit"),
  );
  if (yield* isHere) return version;
  yield* signedGit(git, signIn, {
    operation: "joca.github.fetch",
    cwd,
    args: [
      "fetch",
      "--quiet",
      "--no-tags",
      "--no-write-fetch-head",
      "--no-recurse-submodules",
      "--",
      at,
      ref,
    ],
    timeoutMs: 600_000,
  }).pipe(Effect.mapError((error) => refuse(`GitHub did not answer. ${error.detail}`)));
  if (!(yield* isHere)) return yield* refuse(`${branch} changed on GitHub meanwhile. Try again.`);
  return version;
});

const UNFINISHED = [
  ["MERGE_HEAD", "a merge"],
  ["rebase-merge", "a rebase"],
  ["rebase-apply", "a rebase"],
  ["CHERRY_PICK_HEAD", "a cherry-pick"],
  ["REVERT_HEAD", "a revert"],
  ["sequencer", "a cherry-pick or a revert"],
  ["BISECT_LOG", "a bisect"],
] as const;

/** What Git still has open in this folder, or null. */
const unfinishedWork = Effect.fn("JocaGithub.unfinishedWork")(function* (
  git: Git,
  fileSystem: Pick<FileSystem.FileSystem, "exists">,
  cwd: string,
) {
  const directory = yield* readGit(git, cwd, ["rev-parse", "--absolute-git-dir"]);
  if (directory === null) return yield* refuse("Git could not read this folder.");
  for (const [file, what] of UNFINISHED) {
    const open = yield* fileSystem
      .exists(`${directory}/${file}`)
      .pipe(Effect.mapError(() => refuse("Git could not read this folder.")));
    if (open) return what;
  }
  const conflicts = yield* readGit(git, cwd, ["ls-files", "--unmerged"]);
  if (conflicts === null) return yield* refuse("Git could not read this folder.");
  return conflicts === "" ? null : "files in conflict";
});

const unreadable = () => refuse("Git could not read this folder. Nothing was changed.");

/** Git's names as they are, whatever they hold; a list cut short fails. */
const namesOf = (git: Git, cwd: string, args: ReadonlyArray<string>) =>
  git
    .execute({
      operation: "joca.github.names",
      cwd,
      args,
      timeoutMs: 120_000,
      maxOutputBytes: 256_000_000,
    })
    .pipe(
      Effect.filterOrFail(({ stdoutTruncated }) => !stdoutTruncated, unreadable),
      Effect.map(({ stdout }) => stdout.split("\0").filter(Boolean)),
      Effect.mapError(unreadable),
    );

/** Everything on the disk that Git does not track, ignored or not; a folder of only such is one name. */
const untracked = (git: Git, root: string, within: ReadonlyArray<string> = []) =>
  namesOf(git, root, [
    "ls-files",
    "--others",
    ...(within.length === 0 ? ["--directory", "--no-empty-directory"] : []),
    "-z",
    "--",
    ...within.map((name) => `:(literal)${name}`),
  ]);

/** Tracked files whose changes Git was told not to look at. */
const marked = (git: Git, root: string) =>
  namesOf(git, root, ["ls-files", "-v", "-z"]).pipe(
    Effect.map((entries) =>
      entries.filter((entry) => /^[a-zS] /u.test(entry)).map((entry) => entry.slice(2)),
    ),
  );

/** One name for all the spellings that are one file on macOS or Windows. */
const spelled = (path: string) => path.normalize("NFC").toLowerCase();
const foldersOf = (path: string) =>
  [...path.matchAll(/\//gu)].map(({ index }) => path.slice(0, index));

/** The person's files that going from here to `tree` would write over and Git could not bring back. */
const inTheWay = Effect.fn("JocaGithub.inTheWay")(function* (
  git: Git,
  fileSystem: Pick<FileSystem.FileSystem, "exists" | "readDirectory" | "readLink">,
  root: string,
  tree: string,
) {
  const changes = yield* namesOf(git, root, [
    "diff-tree",
    "-r",
    "-z",
    "--raw",
    "--no-renames",
    "--ignore-submodules=none",
    "HEAD",
    tree,
  ]);
  const changed = new Set<string>();
  const written = new Set<string>();
  const arriving = new Set<string>();
  const submodules: Array<string> = [];
  for (let at = 0; at + 1 < changes.length; at += 2) {
    const [before, after] = changes[at]!.slice(1).split(" ");
    const path = spelled(changes[at + 1]!);
    if (after === "160000") {
      // Git makes a folder for a new submodule, over any file there, and leaves one already there alone.
      if (before !== "160000") arriving.add(path);
      continue;
    }
    changed.add(path);
    if (after !== "000000") written.add(path);
    if (before === "160000") submodules.push(changes[at + 1]!);
  }
  if (changed.size === 0 && arriving.size === 0) return [];
  const writtenInside = new Set([...written, ...arriving].flatMap(foldersOf));
  const takesPlaceOf = (path: string, isFolder = false) =>
    changed.has(path) ||
    (!isFolder && arriving.has(path)) ||
    foldersOf(path).some((folder) => written.has(folder));

  const found: Array<string> = [];
  const open: Array<string> = [];
  for (const name of yield* untracked(git, root)) {
    const path = spelled(name.replace(/\/$/u, ""));
    if (takesPlaceOf(path, name.endsWith("/"))) found.push(name);
    else if (writtenInside.has(path)) (name.endsWith("/") ? open : found).push(name);
  }
  if (open.length > 0) {
    for (const name of yield* untracked(git, root, open)) {
      const path = spelled(name.replace(/\/$/u, ""));
      if (takesPlaceOf(path, name.endsWith("/")) || writtenInside.has(path)) found.push(name);
    }
  }
  for (const name of yield* marked(git, root)) {
    const path = spelled(name);
    if (!takesPlaceOf(path) && !writtenInside.has(path)) continue;
    const there = yield* fileSystem.exists(`${root}/${name}`).pipe(
      Effect.flatMap((exists) =>
        exists
          ? Effect.succeed(true)
          : fileSystem.readLink(`${root}/${name}`).pipe(Effect.as(true)),
      ),
      Effect.orElseSucceed(() => false),
    );
    if (there) found.push(name);
  }
  for (const name of submodules) {
    const path = spelled(name);
    if (!written.has(path) && !writtenInside.has(path)) continue;
    const files = yield* fileSystem
      .readDirectory(`${root}/${name}`)
      .pipe(Effect.orElseSucceed(() => []));
    if (files.length > 0) found.push(`${name}/`);
  }
  return found;
});

/**
 * Everything a failed join could have changed: branch, commit, index, the tracked files' contents,
 * and what Git does not show, by size and time.
 */
const pictureOf = Effect.fnUntraced(function* (
  git: Git,
  fileSystem: Pick<FileSystem.FileSystem, "stat">,
  root: string,
) {
  const read = (args: ReadonlyArray<string>, stdin?: string) =>
    git
      .execute({
        operation: "joca.github.picture",
        cwd: root,
        args,
        timeoutMs: 60_000,
        ...(stdin === undefined ? {} : { stdin }),
      })
      .pipe(
        Effect.map(({ stdout }) => stdout),
        Effect.orElseSucceed(() => null),
      );
  const changed = yield* read(["diff", "--name-only", "--diff-filter=d", "HEAD"]);
  if (changed === null) return null;
  const hidden = yield* Effect.all([untracked(git, root), marked(git, root)]).pipe(
    Effect.map((names) => names.flat()),
    Effect.flatMap(
      Effect.forEach(
        (name) =>
          name.endsWith("/")
            ? Effect.succeed(name)
            : fileSystem.stat(`${root}/${name}`).pipe(
                Effect.map(
                  ({ mtime, size }) =>
                    `${name} ${size} ${Option.getOrUndefined(mtime)?.getTime() ?? ""}`,
                ),
                Effect.orElseSucceed(() => name),
              ),
        { concurrency: 16 },
      ),
    ),
    Effect.orElseSucceed(() => null),
  );
  const parts = [
    hidden?.join("\n") ?? null,
    yield* read(["rev-parse", "HEAD"]),
    yield* read(["rev-parse", "--symbolic-full-name", "HEAD"]),
    yield* read(["status", "--porcelain=v2", "--untracked-files=all"]),
    changed === "" ? "" : yield* read(["hash-object", "--no-filters", "--stdin-paths"], changed),
  ];
  return parts.includes(null) ? null : parts.join("\0");
});

export interface PreparedSync {
  /** The commits the action is about: an approval is for these and no others. */
  readonly versions: ReadonlyArray<string>;
  /** It already happened, so there is nothing left to do. */
  readonly done: boolean;
  readonly run: Effect.Effect<void, JocaGithubError>;
}

/** Checks a sync against the repository as it is now, and says how to carry it out. */
export const prepareSync = Effect.fn("JocaGithub.prepareSync")(function* (
  git: Git,
  fileSystem: Pick<
    FileSystem.FileSystem,
    "exists" | "makeTempFileScoped" | "readDirectory" | "readLink" | "stat" | "writeFileString"
  >,
  input: SyncRequest,
  options: {
    readonly cwd: string;
    readonly destination: Destination;
    readonly signIn: SignIn;
    /** The commits an earlier try of this same request was about: it sends those or nothing. */
    readonly earlier?: ReadonlyArray<string>;
  },
) {
  const { cwd, destination, signIn, earlier } = options;
  if (!isName(input.ref) || (input.sourceRef !== undefined && !isName(input.sourceRef))) {
    return yield* refuse("Use the exact name of a branch or tag.");
  }
  const notOpen = unfinishedWork(git, fileSystem, cwd).pipe(
    Effect.filterOrFail(
      (open) => open === null,
      (open) =>
        refuse(`This folder has ${open} still to finish. Nothing was changed. Finish it first.`),
    ),
  );
  yield* notOpen;
  /** A change to this folder: never cut halfway by a clock or by whoever asked going away. */
  const change = (args: readonly string[]) =>
    git
      .execute({
        operation: "joca.github.sync",
        // Undoing would otherwise reset the submodules' own files too.
        args: ["-c", "submodule.recurse=false", ...args],
        cwd,
        timeoutMs: null,
      })
      .pipe(Effect.uninterruptible);

  const target =
    input.operation === "publish" ? `refs/tags/${input.ref}` : `refs/heads/${input.ref}`;
  const at = readsFrom(destination);
  const versionOf = (ref: string, missing: string) =>
    readGit(git, cwd, ["rev-parse", "--verify", "--quiet", ref]).pipe(
      Effect.filterOrFail(
        (version): version is string => version !== null && isObjectId(version),
        () => refuse(missing),
      ),
    );
  const current = git
    .readCurrentBranch(cwd)
    .pipe(Effect.mapError(() => refuse("Git could not say which branch this folder is on.")));
  const onTarget = current.pipe(
    Effect.filterOrFail(
      (branch) => branch === input.ref,
      (branch) => refuse(`This folder is on ${branch ?? "no branch"}, not on ${input.ref}.`),
    ),
  );
  /** What each address has at the target now; one that does not answer fails it. */
  const everywhere = Effect.forEach(destination.push, (url) =>
    versionThere(git, cwd, signIn, url, target).pipe(Effect.map((version) => ({ url, version }))),
  );

  const push = Effect.fnUntraced(function* (version: string | null, args: readonly string[]) {
    const spec = `${version ?? ""}:${target}`;
    const command = [
      "push",
      "--no-follow-tags",
      "--recurse-submodules=no",
      ...args,
      "--",
      destination.name,
      spec,
    ];
    if (signIn.env !== undefined && version !== null) {
      yield* runProjectChecks(version);
    }
    const sent = yield* signedGit(git, signIn, {
      operation: "joca.github.sync",
      args: command,
      cwd,
      timeoutMs: 1_800_000,
      pushes: true,
    }).pipe(Effect.result);
    if (sent._tag === "Success") return;
    // The answer may have been lost after GitHub took it, or one of several places may have.
    const now = yield* everywhere.pipe(Effect.orElseSucceed(() => null));
    if (now === null) {
      return yield* refuse(
        `GitHub did not confirm it, and could not be asked again. ${sent.failure.detail}`,
      );
    }
    const took = now.filter((place) => place.version === version);
    if (took.length === now.length) return;
    return yield* refuse(
      took.length === 0
        ? `GitHub did not take it. ${sent.failure.detail}`
        : `It reached ${took.map(({ url }) => normalizeGitRemoteUrl(url)).join(", ")}, but not the other addresses. ${sent.failure.detail}`,
    );
  });
  /** The project's own checks before a push, run apart so they never see the account's key. */
  const runProjectChecks = Effect.fn("JocaGithub.runProjectChecks")(
    function* (version: string) {
      const file = yield* fileSystem.makeTempFileScoped({ prefix: "joca-push-" });
      for (const { url, version: there } of yield* everywhere) {
        const none = "0".repeat(version.length);
        yield* fileSystem.writeFileString(
          file,
          `${target} ${version} ${target} ${there ?? none}\n`,
        );
        yield* git.execute({
          operation: "joca.github.checks",
          args: [
            "hook",
            "run",
            "--ignore-missing",
            `--to-stdin=${file}`,
            "pre-push",
            "--",
            destination.name,
            url,
          ],
          cwd,
          timeoutMs: 1_800_000,
        });
      }
    },
    Effect.scoped,
    Effect.mapError((error) =>
      error._tag === "JocaGithubError"
        ? error
        : refuse(
            `The project's own checks before sending did not pass, so nothing was sent. ${"detail" in error ? error.detail : ""}`,
          ),
    ),
  );

  /**
   * Joins `args` in, once `tree`, what the folder will hold after it, is known to take nothing of the
   * person's with it. When it cannot, undoes only what it began, and says how the folder is now.
   */
  const join = Effect.fnUntraced(function* (
    root: string,
    tree: string,
    args: readonly string[],
    failure: string,
  ) {
    const before = yield* pictureOf(git, fileSystem, root);
    if (before === null) return yield* unreadable();
    // Last, right before Git writes: the picture takes long in a big folder, and files appear meanwhile.
    const blocked = yield* inTheWay(git, fileSystem, root, tree);
    if (blocked.length > 0) {
      const more = blocked.length > 5 ? ` and ${blocked.length - 5} more` : "";
      return yield* refuse(
        `${blocked.slice(0, 5).join(", ")}${more}: this would write over what is here and Git does not keep it (ignored, untracked or marked files). Nothing was changed. The person has to move or keep a copy of it first.`,
      );
    }
    yield* change(["merge", "--no-autostash", ...args]).pipe(
      Effect.catch((error) =>
        Effect.gen(function* () {
          // Nothing was open before, so an open merge is the one this command began.
          if (
            (yield* readGit(git, cwd, ["rev-parse", "--verify", "--quiet", "MERGE_HEAD"])) !== null
          ) {
            yield* change(["merge", "--abort"]).pipe(Effect.ignore);
          }
          const same = (yield* pictureOf(git, fileSystem, root)) === before;
          return yield* refuse(
            `${failure} ${error.detail} ${
              same
                ? "The folder is as it was."
                : "The folder is not exactly as it was: look at `git status` before going on."
            }`,
          );
        }),
      ),
      Effect.uninterruptible,
    );
    // Git can say it went well and still leave conflicts behind.
    const open = yield* unfinishedWork(git, fileSystem, cwd);
    if (open !== null) {
      return yield* refuse(
        `The versions were joined, but this folder has ${open} still to finish. Look at \`git status\` before going on.`,
      );
    }
  });
  const rootOf = readGit(git, cwd, ["rev-parse", "--show-toplevel"]).pipe(
    Effect.filterOrFail((root): root is string => root !== null, unreadable),
  );
  const isIn = (older: string, newer: string) =>
    readGit(git, cwd, ["merge-base", "--is-ancestor", older, newer]).pipe(
      Effect.map((answer) => answer !== null),
    );

  /** What the folder would hold after joining `source`, worked out without touching it. */
  const treeAfter = Effect.fnUntraced(function* (root: string, source: string) {
    const failure = "The two branches could not be joined.";
    const { exitCode, stdout, stderr } = yield* git
      .execute({
        operation: "joca.github.preview",
        cwd: root,
        args: ["merge-tree", "--write-tree", "-z", "--name-only", "--no-messages", "HEAD", source],
        allowNonZeroExit: true,
        timeoutMs: 600_000,
      })
      .pipe(Effect.mapError((error) => refuse(`${failure} ${error.detail}`)));
    const [tree, ...conflicts] = stdout.split("\0").filter(Boolean);
    if (exitCode === 0 && tree !== undefined && isObjectId(tree)) return tree;
    if (exitCode === 1) {
      return yield* refuse(
        `${failure} Both changed ${conflicts.slice(0, 10).join(", ")}. The folder is as it was.`,
      );
    }
    // An older Git does not know `--write-tree` and answers with how to use the command.
    const why = exitCode === 129 ? "Joining here needs Git 2.38 or later." : "";
    return yield* refuse(
      [failure, why, stderr.trim().slice(0, 300), "The folder is as it was."]
        .filter(Boolean)
        .join(" "),
    );
  });

  switch (input.operation) {
    case "push":
    case "publish": {
      const version =
        earlier?.[0] ?? (yield* versionOf(target, `${input.ref} does not exist in this folder.`));
      return {
        versions: [version],
        done:
          earlier !== undefined && (yield* everywhere).every((place) => place.version === version),
        run: push(version, []),
      } satisfies PreparedSync;
    }
    case "delete": {
      const there = yield* everywhere;
      const version = earlier?.[0] ?? there[0]!.version;
      if (earlier !== undefined && there.every((place) => place.version === null)) {
        return { versions: earlier, done: true, run: Effect.void } satisfies PreparedSync;
      }
      if (version === null) return yield* refuse(`${input.ref} does not exist on GitHub.`);
      if (there.some((place) => place.version !== version)) {
        return yield* refuse(
          `${input.ref} is not at the same version everywhere, so nothing was deleted.`,
        );
      }
      return {
        versions: [version],
        done: false,
        run: push(null, [`--force-with-lease=${target}:${version}`]),
      } satisfies PreparedSync;
    }
    case "merge": {
      if (input.sourceRef === undefined || input.sourceRef === input.ref) {
        return yield* refuse("Say which other branch goes into this one, in sourceRef.");
      }
      yield* onTarget;
      const now = yield* versionOf(target, `${input.ref} has no saved version yet.`);
      const source =
        earlier?.[0] ??
        (yield* versionOf(
          `refs/heads/${input.sourceRef}`,
          `${input.sourceRef} does not exist in this folder.`,
        ));
      const versions = earlier ?? [source, now];
      const joined = earlier !== undefined && (yield* isIn(source, now));
      if (!joined && versions[1] !== now) {
        return yield* refuse(`${input.ref} changed since this was first asked. Ask again.`);
      }
      // With nothing unsaved, undoing a merge that conflicts cannot take the person's work with it.
      const clean = readGit(git, cwd, ["status", "--porcelain", "--untracked-files=no"]).pipe(
        Effect.filterOrFail(
          (changes) => changes === "",
          () => refuse("There are changes here not saved in a version. Commit them first."),
        ),
      );
      if (!joined) yield* clean;
      return {
        versions,
        done: joined,
        run: Effect.gen(function* () {
          yield* notOpen;
          yield* onTarget;
          yield* clean;
          if ((yield* versionOf(target, "")) !== now) {
            return yield* refuse(`${input.ref} changed meanwhile. Ask again.`);
          }
          const root = yield* rootOf;
          const tree = yield* treeAfter(root, source);
          yield* join(
            root,
            tree,
            [
              // The way Git worked out `tree`, whatever this branch's own settings say.
              "--strategy=ort",
              "--commit",
              "--no-squash",
              "--no-edit",
              "-m",
              `Merge branch '${input.sourceRef}' into ${input.ref}`,
              source,
            ],
            "The two branches could not be joined.",
          );
          if (!(yield* isIn(source, "HEAD"))) {
            return yield* refuse(
              `Git did not finish joining ${input.sourceRef}. Look at \`git status\` before going on.`,
            );
          }
        }),
      } satisfies PreparedSync;
    }
    case "pull": {
      const here = yield* current;
      // Work that only existed on another machine may have no branch here yet.
      if (input.machine === undefined) yield* onTarget;
      return {
        versions: [],
        done: false,
        run: Effect.gen(function* () {
          const version = yield* bringBranch(git, cwd, signIn, at, input.ref);
          if (version === null) return yield* refuse(`${input.ref} does not exist on GitHub.`);
          if (here === input.ref) {
            yield* notOpen;
            yield* onTarget;
            if (yield* isIn(version, "HEAD")) return;
            if (!(yield* isIn("HEAD", version))) {
              return yield* refuse(
                "This folder and GitHub both have versions the other lacks. Nothing was changed.",
              );
            }
            return yield* join(
              yield* rootOf,
              version,
              ["--ff-only", version],
              "Changed files here are in the way of the update.",
            );
          }
          const mine = yield* readGit(git, cwd, ["rev-parse", "--verify", "--quiet", target]);
          if (mine !== null && !(yield* isIn(mine, version))) {
            return yield* refuse(`${input.ref} has versions here that GitHub lacks.`);
          }
          // Git refuses this for a branch some folder is on.
          yield* change([
            "branch",
            "--no-track",
            ...(mine === null ? [] : ["--force"]),
            "--",
            input.ref,
            version,
          ]).pipe(
            Effect.mapError((error) =>
              refuse(`${input.ref} could not be brought here. ${error.detail}`),
            ),
          );
        }),
      } satisfies PreparedSync;
    }
  }
});

/** Refuses to write where this app never may. */
export const writable = (destination: Destination) =>
  destination.push.some(jocaIsT3Original)
    ? Effect.fail(refuse(JOCA_T3_ORIGINAL_WRITE_REFUSAL))
    : Effect.void;

/** Files with changes GitHub does not have: unsaved ones, and those in versions never sent. */
export const changedHere = Effect.fn("JocaGithub.changedHere")(function* (
  git: Git,
  cwd: string,
  remote: string,
) {
  const unsaved = lines(
    yield* readGit(git, cwd, ["-c", "core.quotePath=false", "diff", "--name-only", "HEAD"]),
  );
  const fresh = lines(
    yield* readGit(git, cwd, [
      "-c",
      "core.quotePath=false",
      "ls-files",
      "--others",
      "--exclude-standard",
      "--full-name",
    ]),
  );
  const unsent = lines(
    yield* readGit(git, cwd, [
      "-c",
      "core.quotePath=false",
      "log",
      "--max-count=200",
      "--name-only",
      "--format=",
      "HEAD",
      "--not",
      `--remotes=${remote}`,
    ]),
  );
  return { unsaved: [...new Set([...unsaved, ...fresh])], unsent: [...new Set(unsent)] };
});

/**
 * Branches with versions this folder never saw on the remote, newest first. One whose branch there
 * was deleted once sent, as after a pull request, only waits with what came after that.
 */
export const unsentBranches = Effect.fn("JocaGithub.unsentBranches")(function* (
  git: Git,
  cwd: string,
  remote: string,
  /** The version this app last sent to a branch of a remote, or null. */
  lastSent: (remote: string, branch: string) => Effect.Effect<string | null>,
) {
  const branches = lines(
    yield* readGit(git, cwd, [
      "for-each-ref",
      "--sort=-committerdate",
      "--count=30",
      "--format=%(refname:lstrip=2)%09%(upstream:track)%09%(upstream:remotename)%09%(upstream:remoteref)",
      "refs/heads",
    ]),
  );
  const found: Array<{ readonly branch: string; readonly versions: number }> = [];
  for (const line of branches) {
    const [branch = "", track, itsRemote = "", itsRef = ""] = line.split("\t");
    const count = (...not: ReadonlyArray<string>) =>
      readGit(git, cwd, [
        "rev-list",
        "--count",
        `refs/heads/${branch}`,
        "--not",
        `--remotes=${remote}`,
        ...not,
      ]);
    const versions = Number(yield* count());
    if (versions === 0 || Number.isNaN(versions)) continue;
    const gone = track === "[gone]";
    const sent =
      (yield* lastSent(remote, branch)) ??
      (gone ? yield* lastSent(itsRemote, itsRef.replace(/^refs\/heads\//u, "")) : null);
    // Without a record nobody can say whether what is here was sent before the branch went away.
    if (gone && sent === null) continue;
    const onlyOld =
      sent !== null &&
      (yield* readGit(git, cwd, ["merge-base", "--is-ancestor", `refs/heads/${branch}`, sent])) !==
        null &&
      (yield* readGit(git, cwd, [
        "show-ref",
        "--verify",
        "--quiet",
        `refs/remotes/${remote}/${branch}`,
      ])) === null;
    if (onlyOld) continue;
    // Null when the version sent is no longer in this folder: then all of them count.
    const after = gone && sent !== null ? yield* count(sent) : null;
    const waiting = after === null ? versions : Number(after);
    if (waiting > 0) found.push({ branch, versions: waiting });
  }
  return found;
});
