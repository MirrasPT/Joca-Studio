/**
 * What a terminal command would do to a repository on GitHub, as far as its text says. Pure.
 * What it cannot read for certain (a variable, a glob, a mirror) comes back as `unclear`, which
 * asks the person: a guess would let the main branch through.
 */
import { comandosDaChamada } from "../comandos/chamada.ts";
import { type Corrida, lerComando, type OndeCorre, type Pasta, pastaDe } from "../comandos/ler.ts";
import type { Palavra } from "../comandos/palavras.ts";
import { publicacao } from "../comandos/publicar.ts";

/**
 * A branch a folder may be on when a command runs, after what the same line did before it.
 * `folder`: only counts if that is another folder of the same worktree. `ifExists`: only counts if
 * that branch already exists, which would have made creating it fail.
 */
export type On = (
  | { readonly at: "disk" }
  | { readonly at: "previous" }
  | { readonly at: "unknown" }
  /** What an alias of the person's leaves it on, if it changes branches. */
  | { readonly at: "alias"; readonly name: string }
  /** `upstream`: the branch on the remote it was just created from, where a push may go. */
  | { readonly at: "branch"; readonly name: string; readonly upstream?: string }
) & { readonly folder?: Pasta; readonly ifExists?: string };

interface Where {
  readonly folder: Pasta;
  /** Left out: the branch the folder is on now. */
  readonly on?: ReadonlyArray<On>;
  /** Only where a `cd` that failed would leave it: says nothing if there is no repository there. */
  readonly maybe?: true;
  /** Not with the environment this app gives the agent: Git's own hook does not see it. */
  readonly away?: true;
  /** Nothing before it in the command makes commits: the «sim» is for the ones there are. */
  readonly settled?: true;
}

/** A `git push` read in the command: only that may get a pass through Git's own hook. */
export type EnvioLido = Where & {
  /** Left out: wherever the folder's own pushes go. */
  readonly remote?: string;
  /** What it sends, when that is not what it changes. */
  readonly source?: string;
};

export type GitAction =
  /**
   * `implicit`: the command does not say where to, so the repository's settings may. `source`: what
   * it sends, when that is not the branch itself.
   */
  | ({
      readonly type: "push";
      readonly branch: string | "current";
      readonly implicit?: true;
    } & EnvioLido)
  /** Merges `sources` into the branch the folder is on. */
  | ({ readonly type: "merge"; readonly sources: ReadonlyArray<string> } & Where)
  /** A command Git does not have: maybe an alias for one it has. */
  | { readonly type: "alias"; readonly folder: Pasta; readonly name: string }
  | { readonly type: "merge-pull-request" }
  /** Commits made on GitHub itself, by one of its tools. `null`: the call does not say where. */
  | {
      readonly type: "write";
      readonly repo: string | null;
      readonly branch: string | null;
      readonly what: string;
    }
  /** `ref`: the one `push` changes on the remote; `refs/tags/*` is every tag. */
  | {
      readonly type: "delete" | "publish";
      readonly what: string;
      readonly ref?: string;
      readonly push?: EnvioLido;
    }
  /** An issue, a pull request or a comment: `repo` as written, or the folder's own. */
  | {
      readonly type: "talk";
      readonly repo: string | null;
      readonly folder: Pasta;
      readonly what: string;
      /** One of the app's own tools: left out, the repository is the chat's project. */
      readonly tool?: true;
    }
  /** A push whose branch the text does not show, and Git's hook does. */
  | { readonly type: "unseen" }
  | { readonly type: "unclear" };

const UNCLEAR: GitAction = { type: "unclear" };
const UNSEEN: GitAction = { type: "unseen" };

const GIT_OPTIONS_WITH_VALUE = new Set([
  "-C",
  "-c",
  "--git-dir",
  "--work-tree",
  "--namespace",
  "--config-env",
  "--exec-path",
]);
const GIT_COMMANDS = new Set(
  "add am annotate apply archive bisect blame branch bundle cat-file check-attr check-ignore check-ref-format checkout checkout-index cherry cherry-pick clean clone column commit commit-graph commit-tree config count-objects credential describe diff diff-files diff-index diff-tree difftool fast-export fast-import fetch filter-branch for-each-ref format-patch fsck gc grep gui hash-object help hook init interpret-trailers lfs log ls-files ls-remote ls-tree maintenance merge merge-base merge-file merge-tree mergetool mktag mktree mv name-rev notes pack-refs prune pull push range-diff read-tree rebase reflog remote repack replace rerere reset restore rev-list rev-parse revert rm send-email send-pack shortlog show show-branch show-ref sparse-checkout stash status stripspace submodule subtree switch symbolic-ref tag unpack-file update-index update-ref update-server-info var verify-commit verify-tag version whatchanged worktree write-tree".split(
    " ",
  ),
);
/** Settings that change where a push goes. */
const PUSH_SETTINGS = /^(?:push|remote|branch|url|include|includeif)\./iu;
/** Settings that would keep Git's own hook from running. */
const HOOK_SETTINGS = /^(?:hook\.|core\.hookspath)/iu;
const HOOK_VARIABLES =
  /(?:\bGIT_CONFIG_(?:COUNT|KEY|VALUE|PARAMETERS)\w*|\bJOCA_GIT_ENVIO)["'}]?\s*=|\b(?:unset|remove-item|ri|clear-item|clear-variable|set-item|si|setx|env\s+-)[^\n;|&]*\b(?:GIT_CONFIG|JOCA_GIT_ENVIO)/iu;
/** They start a program later, or as someone else, without the agent's environment. */
const STARTS_AWAY =
  /^(?:schtasks|at|crontab|runas|systemd-run|wmic|launchctl|psexec|register-scheduledtask|new-scheduledtaskaction|invoke-cimmethod|invoke-command)$/u;
/** Before a push, these leave the commits as they are. */
const QUIET =
  /^(?:|:|cd|pushd|popd|set-location|push-location|pop-location|echo|printf|write-output|write-host|ls|cat|head|tail|grep|rg|test|\[|\[\[|true|pwd|sleep)$/u;
const QUIET_GIT =
  /^(?:status|log|diff|show|fetch|remote|rev-parse|rev-list|config|ls-files|ls-remote|describe|push|add|for-each-ref|symbolic-ref)$/u;
const GIT_VARIABLES = /\bGIT_(?:DIR|WORK_TREE|COMMON_DIR|NAMESPACE|CONFIG\w*)\b\s*=/u;

/** Inside text this does not read, words that would send, merge, publish or delete. */
export const HIDDEN =
  /\bgit\b[^\n]{0,120}\b(?:push|send-pack)\b|\bgh\b[^\n]{0,80}\b(?:merge|delete|release|archive|visibility|PUT|PATCH|DELETE)\b|\b(?:npm|pnpm|yarn|bun)\b[^\n]{0,80}\bpublish\b/iu;

const branchName = (ref: string): string | "current" =>
  ref === "HEAD" || ref === "@" ? "current" : ref.replace(/^(?:refs\/)?heads\//u, "");

const texts = (args: ReadonlyArray<Palavra>) => args.map(({ texto }) => texto);
const isLong = (arg: string, name: string) =>
  arg.length > 2 && `--${name}`.startsWith(arg.split("=")[0]!);

const pushActions = (
  args: ReadonlyArray<Palavra>,
  onde: Where,
  /** Nothing but Git ran before, in this same folder: `--show-current` can be told from here. */
  certo: boolean,
): ReadonlyArray<GitAction> => {
  const refs: Array<Palavra> = [];
  const actions: Array<GitAction> = [];
  let deletes = false;
  let dry = false;
  let onlyRefs = false;
  let tags = false;
  /** `--no-verify`: Git's own hook does not run. */
  let where = onde;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]!.texto;
    if (onlyRefs || !arg.startsWith("-")) refs.push(args[index]!);
    else if (arg === "--") onlyRefs = true;
    else if (arg.startsWith("--")) {
      if (/^--(?:push-option|receive-pack|exec)$/u.test(arg)) index += 1;
      else if (arg === "--help") return [];
      else if (isLong(arg, "dry-run")) dry = true;
      else if (arg === "--no-dry-run") dry = false;
      else if (arg.length > 5 && isLong(arg, "no-verify")) {
        actions.push(UNCLEAR);
        where = { ...onde, away: true };
      } else if (["mirror", "all", "branches", "prune", "repo"].some((name) => isLong(arg, name))) {
        actions.push(UNCLEAR);
        if (arg === "--repo") index += 1;
      } else if (isLong(arg, "tags") || isLong(arg, "follow-tags")) {
        tags = true;
      } else if (isLong(arg, "delete")) deletes = true;
    } else {
      for (const [at, letter] of Array.from(arg.slice(1)).entries()) {
        if (letter === "n") dry = true;
        else if (letter === "h") return [];
        else if (letter === "d") deletes = true;
        else if (letter === "o") {
          if (at === arg.length - 2) index += 1;
          break;
        }
      }
    }
  }
  if (dry) return [];
  const [remote, ...specs] = refs;
  // Outside quotes a variable can hold options and refs, wherever it stands.
  if (remote?.parte === true) return [UNCLEAR];
  const away = where.away === true ? UNCLEAR : UNSEEN;
  const to = remote === undefined ? {} : { remote: remote.texto };
  // Where a variable names the remote, nobody saw where it goes.
  const seen = remote?.dinamica === true ? {} : { push: { ...where, ...to } };
  if (tags) actions.push({ type: "publish", what: "tags", ref: "refs/tags/*", ...seen });
  for (let index = 0; index < specs.length; index += 1) {
    const { texto, dinamica, ramoAtual } = specs[index]!;
    // `$(git branch --show-current)` is `HEAD` by another name.
    const eHead = certo && !deletes && ramoAtual === true && texto === "$()";
    const spec = eHead ? "HEAD" : texto.replace(/^\+/u, "");
    if (spec === "tag") {
      index += 1;
      const tag = specs[index]?.texto;
      actions.push({
        type: "publish",
        what: tag ?? "tag",
        ...(tag === undefined ? {} : { ref: `refs/tags/${tag}`, ...seen }),
      });
      continue;
    }
    const target = spec.includes(":") ? spec.slice(spec.lastIndexOf(":") + 1) : spec;
    if (dinamica && !eHead) actions.push(deletes ? UNCLEAR : away);
    else if (/[*?]/u.test(spec) || target === "") actions.push(UNCLEAR);
    else if (deletes || spec.startsWith(":")) {
      actions.push({
        type: "delete",
        what: target,
        ref: target.startsWith("refs/")
          ? target
          : target.startsWith("tags/")
            ? `refs/${target}`
            : `refs/heads/${branchName(target)}`,
        ...seen,
      });
    } else if (/^(?:refs\/)?tags\//u.test(target)) {
      const tag = target.replace(/^(?:refs\/)?tags\//u, "");
      const source = spec.includes(":") ? { source: spec.slice(0, spec.lastIndexOf(":")) } : {};
      const push = seen.push === undefined ? {} : { push: { ...seen.push, ...source } };
      actions.push({ type: "publish", what: tag, ref: `refs/tags/${tag}`, ...push });
    } else {
      actions.push({
        type: "push",
        ...where,
        ...to,
        branch: branchName(target),
        ...(spec.includes(":")
          ? { source: spec.slice(0, spec.lastIndexOf(":")) }
          : { implicit: true }),
      });
    }
  }
  if (actions.length > 0) return actions;
  return deletes
    ? [UNCLEAR]
    : [{ type: "push", ...where, ...to, branch: "current", implicit: true }];
};

/** What `checkout`, `switch` and the like leave the folder on; null when they change nothing. */
const branchAfter = (
  command: string,
  args: ReadonlyArray<Palavra>,
): { readonly on: On; readonly creates?: string; readonly sure?: true } | null => {
  const list = texts(args);
  const plain = args.filter(({ texto }) => !texto.startsWith("-") || texto === "-");
  const named = ({ texto, dinamica }: Palavra): On =>
    dinamica
      ? { at: "unknown" }
      : texto === "-" || texto === "@{-1}"
        ? { at: "previous" }
        : { at: "branch", name: branchName(texto) };
  switch (command) {
    case "checkout":
    case "switch": {
      const creating = list.findIndex((arg) =>
        /^-[bBcC]|^--(?:orphan|create|force-create)\b/u.test(arg),
      );
      if (creating !== -1) {
        const option = list[creating]!;
        const glued = option.startsWith("--") ? option.split("=")[1] : option.slice(2) || undefined;
        const name = glued ?? args[creating + 1];
        if (name === undefined) return { on: { at: "unknown" } };
        const word = typeof name === "string" ? { ...args[creating]!, texto: name } : name;
        const from = plain.find(({ texto }) => texto !== word.texto)?.texto;
        const upstream = list.includes("--no-track")
          ? undefined
          : /^(?:refs\/remotes\/)?[^/]+\/(.+)$/u.exec(from ?? "")?.[1];
        const on = named(word);
        return {
          on: on.at === "branch" && upstream !== undefined ? { ...on, upstream } : on,
          ...(/^-[BC]|^--force-create/u.test(option) ? { sure: true } : { creates: word.texto }),
        };
      }
      const paths = list.indexOf("--");
      if (paths !== -1 && paths < list.length - 1) return null;
      if (list.includes("-p") || list.includes("--patch")) return null;
      const track = list.some((arg) => arg === "-t" || arg.startsWith("--track"));
      const [target, ...more] = plain;
      if (target === undefined || (command === "checkout" && more.length > 0)) return null;
      return {
        on: named(track ? { ...target, texto: target.texto.replace(/^[^/]+\//u, "") } : target),
      };
    }
    case "branch": {
      const renamed = list.some((arg) => /^-[a-z]*[mM]$/u.test(arg) || arg === "--move");
      const last = plain.at(-1);
      return renamed && last !== undefined ? { on: named(last) } : null;
    }
    case "symbolic-ref":
      return plain[0]?.texto === "HEAD" && plain[1] !== undefined ? { on: named(plain[1]) } : null;
    case "rebase":
      return plain.length > 1 ? { on: named(plain.at(-1)!) } : null;
    case "stash":
      return plain[0]?.texto === "branch" && plain[1] !== undefined
        ? { on: named(plain[1]) }
        : null;
    default:
      return null;
  }
};

const API_WRITES =
  /\/(?:merge|merges|merge-upstream|dispatches|releases)\b|\/git\/refs\b|\/contents\/|\/(?:branches|rulesets)\b|\b(?:mergePullRequest|enablePullRequestAutoMerge|mergeBranch|deleteRef|updateRefs?|createCommitOnBranch|deleteRepository|archiveRepository|updateRepository)\b/u;
/** Doors out of a repository: a public page, someone else's access, or a repository born public. */
const API_ACCESS =
  /\brepos\/[^/\s]+\/[^/\s]+\/(?:pages|collaborators|transfer|deployments|environments|hooks|keys|actions\/secrets)\b|\b(?:orgs|teams)\/[^\s]+\/(?:memberships|members|repos|invitations)\b|\buser\/repos\b/u;
/** Settings of a repository that open it to everyone, close it, or move its main branch. */
const API_SETTINGS = /\b(?:private|visibility|archived|default_branch)["']?\s*[=:]/u;

const apiActions = (text: string, what: string): ReadonlyArray<GitAction> => {
  const methods = [...text.matchAll(/\s(?:-X|--method|--request|-[Mm]ethod)[ =]?["']?(\w+)/gu)].map(
    ([, method]) => method!.toUpperCase(),
  );
  const sends = /\s(?:-f|-F|--field|--raw-field|--input|-d|--data\S*|--json|-Body)\b/u.test(text);
  if (methods.includes("DELETE")) return [{ type: "delete", what }];
  const writes =
    methods.length === 0 ? sends : methods.some((method) => /^(?:PUT|POST|PATCH)$/u.test(method));
  // A query kept in a file or a variable cannot be read.
  const hidden = /\bgraphql\b/u.test(text) && /--input\b|query=@|query=\$/u.test(text);
  const guarded =
    API_WRITES.test(text) || API_ACCESS.test(text) || API_SETTINGS.test(text) || hidden;
  if (!writes) return [];
  if (guarded) return [UNCLEAR];
  const repo = /\brepos\/([^/\s"']+\/[^/\s"']+)\/(?:issues|pulls|comments)\b/u.exec(text)?.[1];
  // `repos/{owner}/{repo}` is the folder's own.
  return repo === undefined
    ? []
    : [{ type: "talk", repo: repo.includes("{") ? null : repo, folder: null, what }];
};

/** `-R dev/app`, or the address of an issue or a pull request. */
const repoOf = (words: ReadonlyArray<string>): string | null => {
  const at = words.findIndex((word) => /^(?:-R|--repo)/u.test(word));
  const option = at === -1 ? undefined : words[at]!.replace(/^(?:-R|--repo)=?/u, "");
  const named = option === "" ? words[at + 1] : option;
  return (
    named?.replace(/^(?:https:\/\/)?github\.com\//u, "") ??
    /^https:\/\/github\.com\/([^/]+\/[^/]+)\//u.exec(
      words.find((word) => /^https:/u.test(word)) ?? "",
    )?.[1] ??
    null
  );
};

const ghActions = (args: ReadonlyArray<Palavra>, folder: Pasta): ReadonlyArray<GitAction> => {
  const words = texts(args);
  const talk = (what: string): GitAction => ({ type: "talk", repo: repoOf(words), folder, what });
  const [area, action, ...rest] = words.filter(
    (word, index) =>
      !/^(?:-R|--repo)/u.test(word) && !/^(?:-R|--repo)$/u.test(words[index - 1] ?? ""),
  );
  if (args.some(({ parte, texto }, index) => parte && index < 3 && texto.startsWith("$")))
    return [UNCLEAR];
  if (rest.includes("--help") || rest.includes("-h")) return [];
  const what = rest.find((arg) => !arg.startsWith("-")) ?? area ?? "";
  switch (area) {
    case "pr":
      if (action === "merge" && !rest.includes("--disable-auto"))
        return [{ type: "merge-pull-request" }];
      if (action === "close" && rest.some((arg) => arg === "--delete-branch" || arg === "-d")) {
        return [{ type: "delete", what }];
      }
      return /^(?:create|comment|edit|review|close|reopen|ready)$/u.test(action ?? "")
        ? [talk(`pr ${action}`)]
        : [];
    case "issue":
      return /^(?:create|comment|edit|close|reopen|lock|unlock|pin|transfer|develop)$/u.test(
        action ?? "",
      )
        ? [talk(`issue ${action}`)]
        : [];
    case "stack":
      return action === "merge" ? [{ type: "merge-pull-request" }] : [];
    case "release":
      if (action === "delete" || action === "delete-asset") return [{ type: "delete", what }];
      return action === "create" || action === "edit" || action === "upload"
        ? [{ type: "publish", what }]
        : [];
    case "repo":
      if (action === "delete" || action === "archive") return [{ type: "delete", what }];
      if (action === "sync") return [UNCLEAR];
      if (action === "create") return rest.includes("--private") ? [] : [{ type: "publish", what }];
      return action === "edit" && rest.some((arg) => /^--(?:visibility|default-branch)/u.test(arg))
        ? [{ type: "publish", what }]
        : [];
    case "workflow":
      return action === "run" ? [{ type: "publish", what }] : [];
    case "alias":
      return action === "set" && /merge|delete|api|release|repo|!/u.test(rest.join(" "))
        ? [UNCLEAR]
        : [];
    case "api":
      return apiActions(
        ` ${words.join(" ")}`,
        words.slice(1).find((word) => word.includes("/")) ?? "",
      ).map((found) => (found.type === "talk" ? { ...found, folder } : found));
    default:
      return [];
  }
};

const isHttp = /^(?:curl|wget|http|https|xh|invoke-restmethod|invoke-webrequest|irm|iwr)$/u;

/** The actions `command` takes that the owner's GitHub rule looks at, in order. */
export const gitActionsOf = (
  command: string,
  options: {
    readonly folder: Pasta;
    readonly shell: OndeCorre["shell"];
    readonly home?: string | undefined;
    readonly exists?: OndeCorre["existe"];
  },
): ReadonlyArray<GitAction> => {
  const { corridas, opacos } = lerComando(command, {
    pasta: options.folder,
    shell: options.shell,
    casa: options.home,
    existe: options.exists,
  });
  const actions: Array<GitAction> = [];
  /** The branch changes so far, in order, with the folder and the `&&` chain each belongs to. */
  const changes: Array<{ folder: Pasta; chain: number; on: On; creates?: string; sure?: true }> =
    [];
  let configured = GIT_VARIABLES.test(command);
  let aliased = false;
  let moved = false;
  /** Some other program ran, which may have changed the branch unseen. */
  let other = false;
  /** Git's own hook would not run, or not as this app set it. */
  let unhooked = HOOK_VARIABLES.test(command);
  if (unhooked) actions.push(UNCLEAR);

  const branchesIn = (folder: Pasta, chain: number): ReadonlyArray<On> | undefined => {
    if (changes.length === 0) return undefined;
    let on: Array<On> = [{ at: "disk" }];
    for (const change of changes) {
      if (change.folder !== folder || folder === null) {
        on.push({ ...change.on, folder: change.folder });
      } else if (change.chain === chain || change.sure === true) on = [change.on];
      else if (change.creates !== undefined) {
        const ifExists = change.creates;
        on = [change.on, ...on.map((before) => ({ ...before, ifExists }))];
      } else on.unshift(change.on);
    }
    return on;
  };

  const git = ({ args, pastas, cadeia, longe }: Corrida) => {
    let folders = pastas;
    let index = 0;
    let settings = configured;
    for (; index < args.length && args[index]!.texto.startsWith("-"); index += 1) {
      const option = args[index]!.texto;
      const value = args[index + 1];
      if (option === "-C") folders = folders.map((folder) => pastaDe(folder, value));
      if (/^--(?:git-dir|work-tree|namespace)/u.test(option)) folders = [null];
      if (option.startsWith("--config-env")) settings = true;
      if (
        option === "-c" &&
        /^(?:alias|push|remote|branch|url|include)/iu.test(value?.texto ?? "$")
      ) {
        settings = true;
      }
      if (option === "-c" && HOOK_SETTINGS.test(value?.texto ?? "")) unhooked = true;
      if (GIT_OPTIONS_WITH_VALUE.has(option)) index += 1;
    }
    const word = args[index];
    if (word === undefined) return;
    const rest = args.slice(index + 1);
    const list = texts(rest);
    const plain = list.filter((arg) => !arg.startsWith("-"));
    if (word.dinamica) {
      actions.push(UNCLEAR);
      return;
    }
    const command = word.texto;
    const wheres = folders.map((folder, at): Where => {
      const on = branchesIn(folder, cadeia);
      return {
        folder,
        ...(on === undefined ? {} : { on }),
        ...(at === 0 ? {} : { maybe: true as const }),
        ...(longe === true || unhooked ? { away: true as const } : {}),
        ...(moved ? {} : { settled: true as const }),
      };
    });
    if (!QUIET_GIT.test(command) && !list.includes("--show-current")) moved = true;
    if (!GIT_COMMANDS.has(command)) {
      if (settings || aliased) actions.push(UNCLEAR);
      else {
        for (const { folder } of wheres) {
          actions.push({ type: "alias", folder, name: command });
          changes.push({ folder, chain: -1, on: { at: "alias", name: command } });
        }
      }
      return;
    }
    switch (command) {
      case "push": {
        const certo = folders === pastas && !other;
        const found = wheres.flatMap((where) => pushActions(rest, where, certo));
        actions.push(...((settings || unhooked) && found.length > 0 ? [UNCLEAR] : found));
        break;
      }
      case "send-pack":
        actions.push(UNCLEAR);
        break;
      case "subtree":
        if (list[0] === "push") actions.push(UNCLEAR);
        break;
      case "config": {
        const writes = !list.some((arg) =>
          /^(?:--(?:get\S*|list|unset\S*)|-l|get|list|unset)$/u.test(arg),
        );
        const key = plain.find((arg) => arg.includes(".") && !/[\\/]/u.test(arg)) ?? "";
        if (writes && (plain.length > 1 || key === "") && (key === "" || PUSH_SETTINGS.test(key)))
          configured = true;
        if (writes && /^alias\./iu.test(key)) aliased = true;
        if (!list.some((arg) => /^(?:--get\S*|--list|-l|get|list)$/u.test(arg))) {
          if (HOOK_SETTINGS.test(key) && (plain.length > 1 || !writes)) {
            unhooked = true;
            actions.push(UNCLEAR);
          }
        }
        break;
      }
      case "merge":
        if (!list.some((arg) => /^--(?:abort|continue|quit)$/u.test(arg))) {
          for (const where of wheres) {
            actions.push({ type: "merge", ...where, sources: plain.length > 0 ? plain : ["@{u}"] });
          }
        }
        break;
      case "pull":
        if (plain.length < 2) break;
        for (const where of wheres) {
          actions.push({
            type: "merge",
            ...where,
            sources: plain.slice(1).map((ref) => `${plain[0]}/${ref.replace(/:.*$/u, "")}`),
          });
        }
        break;
      case "branch":
        if (
          list.some((arg) => /^-[a-zA-Z]*D/u.test(arg)) ||
          (list.some((arg) => arg === "--delete" || /^-[a-z]*d/u.test(arg)) &&
            list.some((arg) => arg === "--force" || /^-[a-z]*f/u.test(arg)))
        ) {
          actions.push({ type: "delete", what: plain.join(", ") || "branch" });
        }
        if (list.some((arg) => /^(?:-u|--set-upstream-to)/u.test(arg))) configured = true;
        break;
      case "tag":
        if (list.some((arg) => arg === "--delete" || arg === "-d")) {
          actions.push({ type: "delete", what: plain.join(", ") || "tag" });
        }
        break;
      default:
        break;
    }
    const after = branchAfter(command, rest);
    if (after !== null)
      for (const folder of folders) changes.push({ folder, chain: cadeia, ...after });
  };

  for (const run of corridas) {
    const { programa, args, linha } = run;
    if (programa === "git") git(run);
    else if (programa === "gh") {
      actions.push(...ghActions(args, run.pastas[0] ?? null));
      const [area, action] = texts(args);
      if (area === "pr" && action === "checkout") {
        changes.push({ folder: run.pastas[0]!, chain: run.cadeia, on: { at: "unknown" } });
      }
    } else if (programa === "") {
      // `$G push`: whatever it runs, it may be Git.
      if (args.some(({ texto }) => /^(?:push|merge|publish)$/u.test(texto))) actions.push(UNCLEAR);
    } else if (isHttp.test(programa)) {
      if (/api\.github\.com/iu.test(linha)) {
        const text = linha
          .replace(/(\s-[a-zA-Z]*X)(?=\w)/gu, " -X ")
          .replace(/^(?:http|https|xh)\s+(?=(?:PUT|POST|PATCH|DELETE)\b)/u, "http -X ");
        const found = apiActions(text, "api.github.com");
        const writes = /\b(?:PUT|POST|PATCH)\b|\s(?:-d|--data\S*|--json|-Body)\b/iu.test(text);
        actions.push(...(found.length > 0 ? found : writes ? [UNCLEAR] : []));
      } else if (
        args.some(({ dinamica, texto }) => dinamica && texto.startsWith("$")) &&
        /api\.github\.com/iu.test(command) &&
        /\b(?:PUT|POST|PATCH|DELETE)\b/u.test(linha)
      ) {
        actions.push(UNCLEAR);
      }
    }
    if (publicacao(run) === "sempre") actions.push({ type: "publish", what: linha });
    if (STARTS_AWAY.test(programa) && HIDDEN.test(command)) actions.push(UNCLEAR);
    if (programa !== "git" && !QUIET.test(programa)) moved = true;
    if (programa === "" || (programa !== "git" && !QUIET.test(programa))) other = true;
  }
  const hidden = opacos.filter((text) => HIDDEN.test(text));
  if (hidden.length > 0) actions.push(UNCLEAR);
  // Said on the same card, so its «sim» is for those too. After a `cd` they may leave from elsewhere.
  if (corridas.every(({ pastas }) => pastas.every((folder) => folder === options.folder))) {
    actions.push(...hidden.flatMap((text) => pushesWritten(text, options)));
  }
  return actions;
};

const MAX_WRITTEN = 5;
/** Whole up to where its text ends: with a variable in it, it is not one of these. */
const WRITTEN = /\bgit\s+push\b[^\n"'`;&|()<>#\\$%{}]*(?=$|[\n"'`;&|)<>#])/gu;
/**
 * The pushes written word for word in a text that is not followed: code, or a script. What runs
 * before each is not known, so they are read as things are now: another commit is another push.
 */
export const pushesWritten = (
  text: string,
  options: Parameters<typeof gitActionsOf>[1],
): ReadonlyArray<GitAction> => {
  // `execFileSync("git", ["push", "origin"])` is one command too.
  const found = new Set(text.replace(/(["'])\s*,\s*\[?\s*(["'])/gu, " ").match(WRITTEN) ?? []);
  return found.size > MAX_WRITTEN
    ? []
    : [...found].flatMap((push) => {
        const actions = gitActionsOf(push, options);
        return actions.every(({ type }) => type === "push") ? actions : [];
      });
};

/** The same, for a call the rules see: any tool that runs a command says something here. */
export const gitActionsOfCall = (call: {
  readonly superficie: "t3" | "claude";
  readonly ferramenta: string;
  readonly argumentos: unknown;
  readonly pasta?: string;
}): ReadonlyArray<GitAction> =>
  comandosDaChamada(call).flatMap(({ texto, ...onde }) =>
    gitActionsOf(texto, {
      folder: onde.pasta,
      shell: onde.shell,
      home: onde.casa,
      exists: onde.existe,
    }),
  );
