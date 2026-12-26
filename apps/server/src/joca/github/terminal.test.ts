import { describe, expect, it } from "vite-plus/test";

import { type GitAction, gitActionsOf } from "./terminal.ts";

/** Where it goes and whether anything may still change it are for the rule and Git's hook. */
const actions = (command: string, shell: "bash" | "powershell", folder: string | null = "/repo") =>
  gitActionsOf(command, { folder, shell }).map((action) => {
    if (action.type === "merge") {
      const { settled: _, ...merge } = action;
      return merge;
    }
    if (action.type === "delete" || action.type === "publish") {
      const { push: _, ...rest } = action;
      return rest;
    }
    if (action.type !== "push") return action;
    const { remote: _, settled: __, ...push } = action;
    return push;
  });
const bash = (command: string) => actions(command, "bash");
/** Without a source, the command leaves something for the repository's settings to say. */
const push = (branch: string, folder: string | null = "/repo", source?: string): GitAction => ({
  type: "push",
  folder,
  branch,
  ...(source === undefined ? { implicit: true } : { source }),
});
/** From where the command would run if its `cd` failed. */
const guess = (branch: string, folder: string | null) =>
  ({ type: "push", folder, branch, implicit: true, maybe: true }) as const;
const unclear: GitAction = { type: "unclear" };

describe("gitActionsOf", () => {
  it.each<[string, ReadonlyArray<GitAction>]>([
    ["git push", [push("current")]],
    ["git push -u origin HEAD 2>&1", [push("current")]],
    ["git push origin feature/x", [push("feature/x")]],
    ["git push origin feature/x:main", [push("main", "/repo", "feature/x")]],
    ["git push --force origin +HEAD:refs/heads/main", [push("main", "/repo", "HEAD")]],
    ["cd /c/dev/other && git push origin main", [push("main", "c:/dev/other")]],
    ["git -C sub push", [push("current", "/repo/sub")]],
    ["cd $DIR; git push", [push("current", null), guess("current", "/repo")]],
    // Another user's Git has none of this chat's settings, so there is no hook there.
    ["git status && sudo git push origin main", [{ ...push("main"), away: true } as GitAction]],
    ['bash -c "git push origin main"', [push("main")]],
    ['echo "$(git push origin main)"', [push("main")]],
    ["git push \\\n  origin main", [push("main")]],
    ["git push origin $BRANCH", [{ type: "unseen" }]],
    ["git push --no-verify origin work", [unclear, { ...push("work"), away: true } as GitAction]],
    ["git push --all", [unclear]],
    ["git -c alias.p=push p origin main", [unclear]],
    ["git push origin --delete old", [{ type: "delete", what: "old", ref: "refs/heads/old" }]],
    ["git push origin :old", [{ type: "delete", what: "old", ref: "refs/heads/old" }]],
    ["git push --tags", [{ type: "publish", what: "tags", ref: "refs/tags/*" }]],
    ["git push origin refs/tags/v1", [{ type: "publish", what: "v1", ref: "refs/tags/v1" }]],
    ["git branch -D old", [{ type: "delete", what: "old" }]],
    ["git merge feature", [{ type: "merge", folder: "/repo", sources: ["feature"] }]],
    ["git pull origin feature", [{ type: "merge", folder: "/repo", sources: ["origin/feature"] }]],
    ["gh pr merge 12 --squash", [{ type: "merge-pull-request" }]],
    ["gh -R a/b pr merge 12", [{ type: "merge-pull-request" }]],
    [
      "gh pr create --title x --body y",
      [{ type: "talk", repo: null, folder: "/repo", what: "pr create" }],
    ],
    [
      "gh api repos/a/b/issues/3/comments -f body=ok",
      [{ type: "talk", repo: "a/b", folder: "/repo", what: "repos/a/b/issues/3/comments" }],
    ],
    ["gh release create v1", [{ type: "publish", what: "v1" }]],
    ["gh repo delete a/b --yes", [{ type: "delete", what: "a/b" }]],
    ["gh api -X PUT repos/a/b/pulls/1/merge", [unclear]],
    [
      "gh api --method DELETE repos/a/b/git/refs/heads/x",
      [{ type: "delete", what: "repos/a/b/git/refs/heads/x" }],
    ],
    ["npm publish --access public", [{ type: "publish", what: "npm publish --access public" }]],
    ["vercel --prod", [{ type: "publish", what: "vercel --prod" }]],
  ])("reads %s", (command, actions) => {
    expect(bash(command)).toEqual(actions);
  });

  it.each([
    "git status",
    "git pull",
    "git pull --rebase",
    "git push --dry-run origin main",
    "git merge --abort",
    "git branch -d merged",
    'git commit -m "explain git push origin main"',
    "git commit -m \"$(cat <<'EOF'\nfix: x\n\ngit push origin main is refused\nEOF\n)\"",
    "echo git push origin main",
    'grep -rn "git push" src',
    "gh api repos/a/b/pulls",
    "gh api repos/a/b/pages",
    "gh api repos/a/b/collaborators",
    "vercel deploy",
  ])("lets %s through", (command) => {
    expect(bash(command)).toEqual([]);
  });

  it("reads PowerShell, where a backslash is part of the path", () => {
    expect(
      actions(String.raw`Set-Location "C:\dev\app"; git push origin main`, "powershell", null),
    ).toEqual([push("main", "C:/dev/app"), guess("main", null)]);
  });

  it.each([
    "gh pr merge 1 --auto",
    "gh pr merge 1 --squash --delete-branch",
    "gh pr --repo dev/app merge 1",
    "gh pr -R dev/app merge 1",
    "gh pr --repo=dev/app merge 1",
    "gh pr -Rdev/app merge 1",
    "gh --repo=dev/app pr merge 1",
    "GH pr merge 1",
    "gh.exe pr merge 1",
    'bash -c "gh pr merge 1"',
    "GH_REPO=dev/app gh pr merge 1",
    "gh api repos/dev/app/pulls/1/merge -X PUT",
    "gh api -XPUT repos/dev/app/pulls/1/merge",
    "gh api --method=PUT repos/dev/app/pulls/1/merge",
    'gh api --method "PUT" "repos/dev/app/pulls/1/merge"',
    "gh api repos/dev/app -X PATCH -F private=false",
    "gh api repos/dev/app --method PATCH -f visibility=public",
    "gh api repos/dev/app -X DELETE",
    "gh api repos/dev/app/pages -X POST",
    "gh api repos/dev/app/collaborators/x -X PUT",
    "gh api repos/dev/app/transfer -f new_owner=x",
    "gh api user/repos -f name=x",
    "curl -X PUT https://api.github.com/repos/dev/app/collaborators/x",
    "gh api -XDELETE repos/dev/app/issues/comments/1",
    "gh api graphql -f query='mutation{mergePullRequest(input:{pullRequestId:\"x\"}){clientMutationId}}'",
    "gh api graphql --input q.json",
    "gh api graphql -F query=@q.graphql",
    "gh api user/repos -f name=x -F private=false",
    "gh api repos/dev/app/git/refs/heads/main -X PATCH -f sha=x",
    "gh api repos/dev/app/contents/a.txt -X PUT -f message=x",
    "gh repo edit --visibility public",
    "gh repo edit --visibility=public",
    "gh repo delete dev/app",
    "gh repo archive dev/app",
    "gh repo create x --public",
    "gh repo create x",
    "gh workflow run deploy.yml",
    "gh pr close 1 --delete-branch",
    "gh pr close 1 -d",
    "gh release create v1",
    "gh release edit v1 --draft=false",
    "gh alias set m 'pr merge' && gh m 1",
    "curl -X PUT https://api.github.com/repos/dev/app/pulls/1/merge",
    "curl -XPUT https://api.github.com/repos/dev/app/pulls/1/merge",
    "curl -XDELETE https://api.github.com/repos/dev/app",
    "curl -sXDELETE https://api.github.com/repos/dev/app",
    "curl --request DELETE https://api.github.com/repos/dev/app",
    "curl --json '{}' https://api.github.com/repos/dev/app/merges",
    "timeout 9 curl -X DELETE https://api.github.com/repos/dev/app",
    "sudo curl -X DELETE https://api.github.com/repos/dev/app",
    "curl -X DELETE https://API.GITHUB.COM/repos/dev/app",
    "curl.exe -X DELETE https://api.github.com/repos/dev/app",
    "http DELETE https://api.github.com/repos/dev/app",
    "curl -d @x https://api.github.com/repos/dev/app/releases",
    "U=https://api.github.com/repos/dev/app; curl -X DELETE $U",
    "pnpm -r publish",
    "pnpm --filter app publish",
    "npm -w pkg publish",
    "npm.cmd publish",
    "npx changeset publish",
    "docker compose push",
    "npx wrangler deploy",
  ])("asks about %s", (command) => {
    expect(bash(command)).not.toEqual([]);
  });

  it.each([
    "git push origin work:main",
    "& git push origin work:main",
    '& "C:\\Program Files\\Git\\cmd\\git.exe" push origin work:main',
    "Start-Process git -ArgumentList 'push origin work:main'",
    'Start-Process git -ArgumentList "push","origin","work:main"',
    'iex "git push origin work:main"',
    "Invoke-Expression 'git push origin work:main'",
    'cmd /c "git push origin work:main"',
    "cmd /c git push origin work:main",
    "git pu`sh origin work:main",
    "$b='main'; git push origin work:$b",
    "git checkout main; git merge work; git push",
    "npm publish",
    "npm.cmd publish",
    "& npm publish",
    "npx.cmd wrangler deploy",
    "Invoke-RestMethod -Method Put https://api.github.com/repos/dev/app/pulls/1/merge",
    "irm https://api.github.com/repos/dev/app -Method Delete",
  ])("asks about %s in PowerShell", (command) => {
    expect(gitActionsOf(command, { folder: "C:/dev/app", shell: "powershell" })).not.toEqual([]);
  });
});
