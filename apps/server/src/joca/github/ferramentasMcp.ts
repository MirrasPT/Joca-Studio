/**
 * What a tool of a GitHub server connected through MCP changes there. No Git runs, so its hook never
 * sees it: this is the only place it is read. Names from github/github-mcp-server (read 2026-12-23);
 * a tool that writes and is not known here comes back as `unclear`, which asks.
 */
import { normalizarNome, registo } from "../assistente/reg/regras/classificar.ts";
import type { GitAction } from "./terminal.ts";

const DO_GITHUB = /github|^gh$/iu;
const SO_LE =
  /^(?:get|list|search|read|fetch|show|view|find|compare|download|ui_get)(?:_|$)|_(?:get|list|search|read)$/u;
/** Only this person's own inbox. */
const SO_MEU = /(?:^|_)notifications?(?:_|$)/u;
const FALA =
  /^(?:(?:add|create|update|edit|close|reopen|lock|unlock|assign|set|submit|request|resolve|unresolve|reply_to|assign_copilot_to)_)?(?:sub_)?(?:issues?|pull_requests?|pr|discussion)(?:_(?:comments?|reviews?|status|labels?|assignees?|reviewers?|title|body|state|type|milestone|with_intent|write|review_write|comment_write|comment_reply))*$|^(?:label_write|add_labels?(?:_to_issue)?|add_comment_to_pending_review|add_reply_to_pull_request_comment|request_copilot_review)$/u;
/** They write in a branch. Another server may give the same tools under a name of its own. */
const NUM_BRANCH =
  /^(?:push_files?|create_or_update_files?|create_file|update_file|create_commit(?:_on_branch)?|commit_files?|create_branch)$/u;

const texto = (valor: unknown) =>
  typeof valor === "string" && valor.trim() !== "" ? valor.trim() : null;

const doRepositorio = (args: Record<string, unknown>): string | null => {
  const repo = texto(args.repo) ?? texto(args.repository) ?? texto(args.repository_full_name);
  if (repo === null) return null;
  const lido = /^(?:https:\/\/(?:www\.)?github\.com\/)?([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/iu;
  const dono = texto(args.owner);
  return lido.exec(repo.includes("/") || dono === null ? repo : `${dono}/${repo}`)?.[1] ?? null;
};

/** `null` when the tool is not one of a GitHub server. */
export const acoesPorMcp = (
  ferramenta: string,
  argumentos: unknown,
): ReadonlyArray<GitAction> | null => {
  const [, servidor, escrito] = /^mcp__(.+?)__(.+)$/u.exec(ferramenta) ?? [];
  if (servidor === undefined || escrito === undefined || servidor === "t3-code") return null;
  // A connector may put the name of the service in the name of the tool too.
  const nome = normalizarNome(escrito).replace(/^github_/u, "");
  const args = registo(argumentos) ?? {};
  const repo = doRepositorio(args);
  const conhecida =
    repo !== null && (NUM_BRANCH.test(nome) || /^(?:delete_file|merge_pull_request)$/u.test(nome));
  if (!DO_GITHUB.test(servidor) && !/^github_/iu.test(escrito) && !conhecida) return null;
  if (SO_LE.test(nome) || SO_MEU.test(nome)) return [];
  const onde = repo === null ? "" : ` em «${repo}»`;
  const what = `${nome}${onde}`;
  if (/(?:^|_)(?:delete|remove)(?:_|$)/u.test(nome) || args.method === "delete") {
    return [{ type: "delete", what }];
  }
  if (/(?:^|_)(?:auto_?)?merge(?:_|$)/u.test(nome)) return [{ type: "merge-pull-request" }];
  if (/(?:^|_)(?:releases?|tags?|gists?|publish|deploy\w*)(?:_|$)/u.test(nome)) {
    return [{ type: "publish", what }];
  }
  if (FALA.test(nome)) return [{ type: "talk", repo, folder: null, what }];
  if (NUM_BRANCH.test(nome)) {
    const ramo = texto(args.branch) ?? texto(args.branch_name);
    return [
      {
        type: "write",
        repo,
        branch: ramo?.replace(/^(?:refs\/)?heads\//u, "") ?? null,
        what,
      },
    ];
  }
  return [{ type: "unclear" }];
};
