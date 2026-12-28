import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

export const JocaGitBranch = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(255),
  Schema.makeFilter(
    (name) =>
      (name !== "HEAD" &&
        name !== "@" &&
        !name.startsWith("-") &&
        !name.startsWith("refs/") &&
        !name.includes("..") &&
        !name.includes("@{") &&
        !/[\s~^:?*[\\\u0000-\u001f\u007f]/u.test(name) &&
        !name.endsWith(".") &&
        name
          .split("/")
          .every((part) => part !== "" && !part.startsWith(".") && !part.endsWith(".lock"))) ||
      "Enter an exact Git branch name.",
  ),
);

export const JocaProtectedBranches = Schema.Array(JocaGitBranch).check(
  Schema.isMinLength(1),
  Schema.makeFilter(
    (branches) =>
      new Set(branches).size === branches.length || "List each protected branch only once.",
  ),
);

/** What the person changed in a repository's main branches: added by hand, and taken out by hand. */
export const JocaMainBranches = Schema.Struct({
  protect: Schema.Array(JocaGitBranch),
  release: Schema.Array(JocaGitBranch),
});
export type JocaMainBranches = typeof JocaMainBranches.Type;

/** One of the person's choices per repository, so it reaches every machine that has it. */
export const JOCA_MAIN_BRANCHES_PREFIX = "jocaMainBranches:";
export const jocaMainBranchesKey = (repositoryKey: string): string =>
  `${JOCA_MAIN_BRANCHES_PREFIX}${repositoryKey}`;

/** Another machine, by `https`, `ssh` or `someone@machine:folder`, with no password written in it. */
const JocaPushAddress = Schema.String.check(
  Schema.isMaxLength(500),
  Schema.makeFilter(
    (address) =>
      (/^(?:(?:https|ssh):\/\/[^\s/]+\/\S+|(?:[\w.-]+@)?[\w.-]{2,}:(?![/:]{2}|:)\S+)$/iu.test(
        address,
      ) &&
        !/^[a-z]+:\/\/[^/@]*:[^/@]*@/iu.test(address)) ||
      "Enter the exact address of a repository on another machine, without a password.",
  ),
);

/** Where 1.1.3 let a push go without asking. No push asks now; the shape stays for older apps. */
export const JocaTrustedPush = Schema.Struct({ address: JocaPushAddress, branch: JocaGitBranch });
export type JocaTrustedPush = typeof JocaTrustedPush.Type;

export const clientFields = {};
export const serverFields = {
  // Nothing reads or changes it since 1.1.4: kept so that 1.1.3 finds its list again.
  jocaTrustedPushes: Schema.Array(JocaTrustedPush).pipe(
    Schema.withDecodingDefault(Effect.succeed([])),
  ),
  jocaGithubGuideSeen: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
};
export const patchFields = {
  jocaTrustedPushes: Schema.optionalKey(Schema.Array(JocaTrustedPush)),
  jocaGithubGuideSeen: Schema.optionalKey(Schema.Boolean),
};
export const projectFields = {
  jocaProtectedBranches: Schema.optionalKey(JocaProtectedBranches),
};
