/**
 * Which branches of a repository are main ones: `main` and `master`, the one the destination calls
 * the default, and what the person added; less what the person took out by hand.
 */
import {
  type JocaMainBranches,
  jocaMainBranchesKey,
  jocaPersonValue,
  type ProjectId,
} from "@t3tools/contracts";
import * as Cache from "effect/Cache";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";

import * as ProjectService from "../../project/ProjectService.ts";
import * as ServerSettings from "../../serverSettings.ts";
import * as GitVcsDriver from "../../vcs/GitVcsDriver.ts";
import { caminhoReal } from "../permissoes/caminhos.ts";
import { GithubCredentialStore } from "./conta.ts";
import { maisUmaVez } from "./publico.ts";
import {
  type Destination,
  mainThere,
  NO_SIGN_IN,
  readGit,
  readRemote,
  readsFrom,
  signInWith,
} from "./repositorio.ts";

const USUAL = ["main", "master"];
/** Followed to where it leads: Git answers `/private/var` for a project opened at `/var`. */
export const samePath = (path: string) => caminhoReal(path).replace(/\/+$/u, "").toLowerCase();

export const isMain = (branches: ReadonlyArray<string>, branch: string) =>
  branches.some((name) => name.toLowerCase() === branch.toLowerCase());

export const makeRamos = Effect.gen(function* () {
  const git = yield* GitVcsDriver.GitVcsDriver;
  const settings = yield* ServerSettings.ServerSettingsService;
  const projects = yield* ProjectService.ProjectService;
  const store = yield* GithubCredentialStore;

  /** The app's account for an HTTPS address on GitHub; anywhere else Git signs in as it always does. */
  const signInTo = Effect.fnUntraced(function* (destination: Destination) {
    if (
      destination.repository === null ||
      !destination.push.concat(destination.fetch).every((url) => url.startsWith("https://"))
    ) {
      return NO_SIGN_IN;
    }
    const token = yield* store.read;
    return token === null ? NO_SIGN_IN : signInWith(token);
  });

  const mains = yield* Cache.makeWith(
    (key: string) => {
      const [folder, name] = key.split("\n") as [string, string];
      return Effect.gen(function* () {
        const destination = yield* readRemote(git, folder, name);
        if (destination === null) return null;
        const signIn = yield* signInTo(destination);
        return yield* maisUmaVez(mainThere(git, folder, signIn, readsFrom(destination)));
      }).pipe(Effect.orElseSucceed(() => null));
    },
    {
      capacity: 200,
      // Without an answer it is asked again soon: until then every branch may be the main one.
      timeToLive: (exit) =>
        Exit.isSuccess(exit) && exit.value !== null ? "5 minutes" : "5 seconds",
    },
  );

  /** The full name: the short one of `refs/remotes/origin/x` changes when a branch is called `origin/x`. */
  const mainAtLastFetch = Effect.fnUntraced(function* (folder: string, remote: string) {
    const prefix = `refs/remotes/${remote}/`;
    const head = yield* readGit(git, folder, ["symbolic-ref", `${prefix}HEAD`]);
    return head?.startsWith(prefix) ? head.slice(prefix.length) : null;
  });

  const protectedBranches = Effect.fn("JocaGithub.protectedBranches")(function* (
    projectId: ProjectId | null,
    folder: string | null,
    /** Without asking the destination, for a page of many projects: what it said last, if anything. */
    quick = false,
  ) {
    const { jocaPerson, projectSettingsOverrides } = yield* settings.getSettings;
    const destination = folder === null ? null : yield* readRemote(git, folder);
    const chosen =
      destination === null
        ? { protect: [], release: [] }
        : (jocaPersonValue(jocaPerson, jocaMainBranchesKey(destination.key)) as JocaMainBranches);
    const key =
      destination === null ? "" : [folder, destination.name, ...destination.push].join("\n");
    const asked =
      destination === null
        ? null
        : quick
          ? Option.getOrNull(yield* Cache.getSuccess(mains, key))
          : yield* Cache.get(mains, key);
    const main =
      asked === null && quick && destination !== null
        ? yield* mainAtLastFetch(folder!, destination.name)
        : asked;
    const before =
      projectId === null ? undefined : projectSettingsOverrides[projectId]?.jocaProtectedBranches;
    const all = [...USUAL, ...(main === null ? [] : [main]), ...(before ?? []), ...chosen.protect];
    return {
      branches: [...new Set(all)].filter((branch) => !chosen.release.includes(branch)),
      released: chosen.release,
      /** Without a remote there is no main branch elsewhere to get wrong. */
      known: destination === null || main !== null,
      remote: destination !== null,
    };
  });

  /** One name for a repository, from any of its folders. */
  const repositoryOf = (folder: string) =>
    readGit(git, folder, ["rev-parse", "--path-format=absolute", "--git-common-dir"]).pipe(
      Effect.map((common) => (common === null ? null : samePath(common).replace(/\/\.git$/u, ""))),
    );

  /** The list that applies in `folder`: its own project's, whichever chat asks. */
  const protectedLists = Effect.fnUntraced(function* (projectId: ProjectId, folder: string | null) {
    const root = folder === null ? null : yield* repositoryOf(folder);
    const owner =
      root === null
        ? undefined
        : (yield* projects.listShells()).find((shell) => samePath(shell.workspaceRoot) === root);
    return yield* protectedBranches(owner?.id ?? projectId, folder);
  });

  return { protectedBranches, protectedLists, repositoryOf, signInTo };
});
