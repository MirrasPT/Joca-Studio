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

import * as ServerSettings from "../../serverSettings.ts";
import * as GitVcsDriver from "../../vcs/GitVcsDriver.ts";
import { GithubCredentialStore } from "./conta.ts";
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

export const makeRamos = Effect.gen(function* () {
  const git = yield* GitVcsDriver.GitVcsDriver;
  const settings = yield* ServerSettings.ServerSettingsService;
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
        return yield* mainThere(git, folder, signIn, readsFrom(destination)).pipe(
          Effect.repeat({ until: (main) => main !== null, times: 1 }),
          Effect.timeoutOption("15 seconds"),
          Effect.map(Option.getOrNull),
        );
      }).pipe(Effect.orElseSucceed(() => null));
    },
    {
      capacity: 200,
      // Without an answer it is asked again soon.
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
    projectId: ProjectId,
    folder: string,
    /** Without asking the destination, for a page of many projects: what it said last, if anything. */
    quick: boolean,
  ) {
    const { jocaPerson, projectSettingsOverrides } = yield* settings.getSettings;
    const destination = yield* readRemote(git, folder);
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
        ? yield* mainAtLastFetch(folder, destination.name)
        : asked;
    const before = projectSettingsOverrides[projectId]?.jocaProtectedBranches;
    const all = [...USUAL, ...(main === null ? [] : [main]), ...(before ?? []), ...chosen.protect];
    return {
      branches: [...new Set(all)].filter((branch) => !chosen.release.includes(branch)),
      released: chosen.release,
    };
  });

  return { protectedBranches, signInTo };
});
