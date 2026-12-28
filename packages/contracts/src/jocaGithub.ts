import * as Schema from "effect/Schema";

import { IsoDateTime, ProjectId } from "./baseSchemas.ts";
import { JocaGitBranch, JocaTrustedPush } from "./jocaGithubSettings.ts";

export {
  JOCA_TRUSTED_PUSHES_MAX,
  JocaGitBranch,
  JocaMainBranches,
  jocaMainBranchesKey,
  JocaProtectedBranches,
  JocaTrustedPush,
} from "./jocaGithubSettings.ts";

export const JocaGithubStatusInput = Schema.Struct({ projectId: ProjectId });
export type JocaGithubStatusInput = typeof JocaGithubStatusInput.Type;

export const JocaGithubOperation = Schema.Literals([
  "push",
  "pull",
  "merge",
  "publish",
  "delete",
  "protect",
]);

/** What a sync does, besides the project, which is the calling thread's. */
export const JocaGithubSyncFields = {
  operation: JocaGithubOperation,
  /** The branch it changes; for `publish`, the tag. */
  ref: JocaGitBranch,
  /** `merge` only: the branch that goes into `ref`. */
  sourceRef: Schema.optionalKey(JocaGitBranch),
  /** `pull` only: the linked machine that still has to send `ref`, by its full name in `joca_github_status`. */
  machine: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(200))),
  /** The same id answers the same finished action again instead of repeating it. */
  requestId: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(128)).annotate({
    description:
      "New for each new piece of work. Reuse it only to repeat the same call, after an approval or a lost answer: it never sends commits made since.",
  }),
};
export const JocaGithubSyncInput = Schema.Struct({
  projectId: ProjectId,
  ...JocaGithubSyncFields,
});
export type JocaGithubSyncInput = typeof JocaGithubSyncInput.Type;

export const JocaGithubSyncResult = Schema.Struct({
  state: Schema.Literals(["done", "needs-approval"]),
  detail: Schema.String,
});
export type JocaGithubSyncResult = typeof JocaGithubSyncResult.Type;

/** Work on one of the person's other machines, for the same repository. */
export const JocaGithubMachine = Schema.Struct({
  name: Schema.String,
  /** False: it did not answer now, so nothing is known about what it has. */
  reached: Schema.Boolean,
  /** Branches with saved versions that never left that machine. */
  unsent: Schema.Array(Schema.Struct({ branch: Schema.String, versions: Schema.Number })),
  /** Files changed there and not saved in a version yet. */
  changedFiles: Schema.Number,
  /** Files changed both there and here since GitHub last had them. */
  sameFiles: Schema.Array(Schema.String),
});
export type JocaGithubMachine = typeof JocaGithubMachine.Type;

export const JocaGithubProjectStatus = Schema.Struct({
  projectId: ProjectId,
  title: Schema.String,
  /** `owner/name`, or null for a folder that is not on GitHub. */
  repository: Schema.NullOr(Schema.String),
  /** What names the repository on every machine; null when it has no remote. */
  repositoryKey: Schema.NullOr(Schema.String),
  /** Every address it reads from or sends to, when they are not all the same place; else empty. */
  addresses: Schema.Array(Schema.String),
  branch: Schema.NullOr(Schema.String),
  /** Files changed since the last saved version. */
  changedFiles: Schema.Number,
  /** Whether the branch is on GitHub, as last seen there. */
  sent: Schema.Literals(["yes", "never", "unknown"]),
  /** Saved versions not sent, and versions on GitHub not brought here; null when not known. */
  ahead: Schema.NullOr(Schema.Number),
  behind: Schema.NullOr(Schema.Number),
  /** GitHub answered in this very reading. */
  confirmed: Schema.Boolean,
  /** When GitHub last answered about this branch. */
  checkedAt: Schema.NullOr(IsoDateTime),
  /** Why GitHub did not answer in this reading. */
  problem: Schema.NullOr(Schema.String),
  protectedBranches: Schema.Array(Schema.String),
  /** Main branches the person took out by hand. */
  releasedBranches: Schema.Array(Schema.String),
  /** False when GitHub did not say which branch is the default one, so sending asks. */
  mainKnown: Schema.Boolean,
  /** Read only when asked about one project. */
  machines: Schema.Array(JocaGithubMachine),
  state: Schema.Literals(["github", "elsewhere", "no-repository", "unreadable"]),
});
export type JocaGithubProjectStatus = typeof JocaGithubProjectStatus.Type;

export const JocaGithubOverview = Schema.Struct({
  account: Schema.NullOr(Schema.String),
  projects: Schema.Array(JocaGithubProjectStatus),
  /**
   * The last check before a push, in Git itself, is off: pushes inside a script are not seen. Null
   * while it is on; absent from a server that does not say.
   */
  pushCheckOff: Schema.optionalKey(
    Schema.NullOr(
      Schema.Struct({
        /** The Git that is too old for it; null when something else kept it from starting. */
        gitVersion: Schema.NullOr(Schema.String),
        neededVersion: Schema.String,
      }),
    ),
  ),
});
export type JocaGithubOverview = typeof JocaGithubOverview.Type;

export const JocaGithubAccountInput = Schema.Struct({
  action: Schema.Literals(["start", "wait", "cancel", "disconnect"]),
  attemptId: Schema.optionalKey(Schema.String),
});
export type JocaGithubAccountInput = typeof JocaGithubAccountInput.Type;

export const JocaGithubAccountResult = Schema.Union([
  Schema.Struct({
    state: Schema.Literal("waiting"),
    attemptId: Schema.String,
    userCode: Schema.String,
  }),
  Schema.Struct({ state: Schema.Literal("connected"), account: Schema.String }),
  Schema.Struct({ state: Schema.Literal("disconnected") }),
]);
export type JocaGithubAccountResult = typeof JocaGithubAccountResult.Type;

export const JocaGithubTrustInput = Schema.Struct({
  action: Schema.Literals(["add", "remove"]),
  push: JocaTrustedPush,
});
export type JocaGithubTrustInput = typeof JocaGithubTrustInput.Type;

/** `public`, `unknown`: everyone reads that repository, or nobody could say, so it was not added. */
export const JocaGithubTrustResult = Schema.Struct({
  state: Schema.Literals(["saved", "public", "unknown", "full"]),
});
export type JocaGithubTrustResult = typeof JocaGithubTrustResult.Type;

export const JOCA_GITHUB_DEVICE_URL = "https://github.com/login/device";

export class JocaGithubError extends Schema.TaggedError<JocaGithubError>()("JocaGithubError", {
  detail: Schema.String,
}) {
  override get message(): string {
    return this.detail;
  }
}
