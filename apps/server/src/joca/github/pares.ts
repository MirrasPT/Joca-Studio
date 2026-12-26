/** GitHub work between the person's linked machines: what each has for a repository, and sending it. */
import { OrchestratorMcpFailure } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as McpInvocationContext from "../../mcp/McpInvocationContext.ts";
import * as ThreadManagementService from "../../orchestration-v2/ThreadManagementService.ts";
import { soLigacoes } from "../cofre/pares.ts";

export const JOCA_GITHUB_PEER_TOOL = "joca_github_peer";

export const PeerRequest = Schema.Struct({
  /** The repository, as `repositoryKey` names it on every machine. */
  repository: Schema.String.check(Schema.isMaxLength(500)),
  /** Send this work branch to GitHub. Left out, only says what is there. */
  send: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(255))),
  /** The main branches the asking machine knows, on top of the ones known here. */
  protect: Schema.optionalKey(Schema.Array(Schema.String)),
});
export type PeerRequest = typeof PeerRequest.Type;

export const PeerAnswer = Schema.Struct({
  unsent: Schema.Array(Schema.Struct({ branch: Schema.String, versions: Schema.Number })),
  changedFiles: Schema.Number,
  /** Changed since GitHub last had them, saved in a version or not. */
  files: Schema.Array(Schema.String),
  /** Why `send` did not happen. */
  refused: Schema.optionalKey(Schema.String),
});
export type PeerAnswer = typeof PeerAnswer.Type;

const JocaGithubPeerTool = Tool.make(JOCA_GITHUB_PEER_TOOL, {
  description: "Linked Joca Studio environments only: this machine's unsent work in a repository.",
  parameters: PeerRequest,
  success: PeerAnswer,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
  ],
})
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, soLigacoes);

export const JocaGithubPeerToolkit = Toolkit.make(JocaGithubPeerTool);
