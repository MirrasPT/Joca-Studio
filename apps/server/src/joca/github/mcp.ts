import {
  JocaGithubProjectStatus,
  JocaGithubSyncFields,
  JocaGithubSyncResult,
  OrchestratorMcpFailure,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as McpInvocationContext from "../../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../../mcp/McpToolAccess.ts";
import * as ThreadManagementService from "../../orchestration-v2/ThreadManagementService.ts";
import * as JocaGithub from "./JocaGithub.ts";

const dependencies = [
  McpInvocationContext.McpInvocationContext,
  ThreadManagementService.ThreadManagementService,
  JocaGithub.JocaGithub,
];

const StatusTool = Tool.make("joca_github_status", {
  description:
    "This thread's project on GitHub, read now: repository, current branch, files changed since the last commit, commits to send (`ahead`) and to bring (`behind`; null when not known, with the reason in `problem`), `protectedBranches`, the project's main branches, and `machines`, the person's other machines: branches never sent from there, and `sameFiles` changed there and here. Call it before you start changing a project and before joca_github_sync. If GitHub or another machine has newer work, say so in one plain sentence and bring it before you change those files.",
  success: JocaGithubProjectStatus,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "GitHub status")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const SyncTool = Tool.make("joca_github_sync", {
  description:
    "Sends and brings this thread's project with the account connected in Joca Studio; use it instead of `git push` in a terminal. When a piece of work that changed the project is done, commit it and push its branch without being asked, unless the user said not to. push: sends branch `ref`. pull: brings `ref`, the current branch, up to date; with `machine`, has that linked machine send `ref` first. merge: merges branch `sourceRef` into `ref`, the current branch. publish: sends tag `ref`. delete: deletes branch `ref` on GitHub. protect: makes `ref` one of the main branches; only the person can undo it, in Settings. Work branches go ahead at once. Pushing or merging into one of `protectedBranches`, sending to a public repository, to several addresses or to a branch whose pull request merges by itself, publishing and deleting need the owner: `needs-approval` means a request was sent and nothing changed; say so, end your turn and make the same call again when told it was approved. Never go around it another way.",
  parameters: Schema.Struct(JocaGithubSyncFields),
  success: JocaGithubSyncResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies,
})
  .annotate(Tool.Title, "GitHub sync")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, true)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

export const toolkit = Toolkit.make(StatusTool, SyncTool);

const failed = (error: { readonly message: string }) =>
  new OrchestratorMcpFailure({ code: "orchestration_error", message: error.message });

export const handlersLayer = McpToolAccess.toLayer(
  toolkit,
  Effect.gen(function* () {
    const github = yield* JocaGithub.JocaGithub;
    const threads = yield* ThreadManagementService.ThreadManagementService;
    const caller = Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const { thread: own } = yield* McpInvocationContext.requireThreadScope(scope, "This tool");
      const thread = yield* threads.getThreadShell(own.threadId).pipe(Effect.mapError(failed));
      return thread ?? (yield* failed({ message: "This thread no longer exists." }));
    });
    return {
      joca_github_status: McpToolAccess.readsAsCaller(() =>
        caller.pipe(
          Effect.flatMap((thread) =>
            github.status(thread.projectId, thread.worktreePath ?? undefined),
          ),
          Effect.catchTags({ JocaGithubError: (error) => Effect.fail(failed(error)) }),
        ),
      ),
      joca_github_sync: McpToolAccess.actsAsCaller((input) =>
        caller.pipe(
          Effect.flatMap((thread) =>
            github.sync(
              { projectId: thread.projectId, ...input },
              {
                threadId: thread.id,
                folder: thread.worktreePath,
                runtimeMode: thread.runtimeMode,
              },
            ),
          ),
          Effect.catchTags({ JocaGithubError: (error) => Effect.fail(failed(error)) }),
        ),
      ),
    };
  }),
);
