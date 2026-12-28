/** Whether a branch can leave from here, and a record of the ones a pull request sent. */
import { JocaGithubError } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import * as GitVcsDriver from "../../vcs/GitVcsDriver.ts";
import { GithubCredentialStore } from "./conta.ts";
import type { AnotarEnvio } from "./enviosRegisto.ts";
import type { Pedidos } from "./pedidos.ts";
import type { makeRamos } from "./ramos.ts";
import {
  type Destination,
  readGit,
  readRemote,
  readsFrom,
  versionThere,
  writable,
} from "./repositorio.ts";

const refuse = (detail: string) => new JocaGithubError({ detail });

const DISCONNECTED =
  "GitHub is disconnected in Joca Studio, so agents do not send from here. The person can connect it again in Settings.";

export const makeEnvio = Effect.fnUntraced(function* (
  { signInTo }: Pick<Effect.Success<typeof makeRamos>, "signInTo">,
  pedidos: Pedidos,
) {
  const git = yield* GitVcsDriver.GitVcsDriver;
  const store = yield* GithubCredentialStore;

  const canSend = Effect.fn("JocaGithub.canSend")(function* (destination: Destination) {
    if (yield* store.disconnected) return yield* refuse(DISCONNECTED);
    yield* writable(destination);
  });

  /** Without it, a branch deleted on GitHub once merged looks like work never sent from here. */
  const anotarEnvio: AnotarEnvio = Effect.fn("JocaGithub.anotarEnvio")(
    function* ({ folder, head }) {
      const branch = head ?? (yield* git.readCurrentBranch(folder));
      if (branch === null) return;
      const ref = `refs/heads/${branch}`;
      const commit = yield* readGit(git, folder, ["rev-parse", "--verify", "--quiet", ref]);
      const target = yield* git.resolvePushTarget(folder, { branch, hasUpstream: true });
      if (commit === null || target === null) return;
      const destination = yield* readRemote(git, folder, target.remoteName);
      if (destination === null) return;
      const there = yield* versionThere(
        git,
        folder,
        yield* signInTo(destination),
        readsFrom(destination),
        `refs/heads/${target.branchName}`,
      );
      if (there === commit) yield* pedidos.keepSent(destination.key, target.branchName, commit);
    },
    Effect.catchCause((cause) =>
      Effect.logWarning("What a pull request sent could not be recorded", { cause }),
    ),
  );

  return { canSend, anotarEnvio };
});
