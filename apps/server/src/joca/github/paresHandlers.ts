import { OrchestratorMcpFailure } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import * as McpInvocationContext from "../../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../../mcp/McpToolAccess.ts";
import { eLigacao } from "../cofre/pares.ts";
import { JocaGithub } from "./JocaGithub.ts";
import { JocaGithubPeerToolkit } from "./pares.ts";

const denied = (message: string) =>
  new OrchestratorMcpFailure({ code: "capability_denied", message });

export const layer = McpToolAccess.toLayer(
  JocaGithubPeerToolkit,
  Effect.gen(function* () {
    const github = yield* JocaGithub;
    return {
      // One tool both reads and sends, so sending checks the link's access here.
      joca_github_peer: McpToolAccess.reads((request) =>
        Effect.gen(function* () {
          const scope = yield* McpInvocationContext.McpInvocationContext;
          if (!eLigacao(scope)) return yield* denied("This tool is only for linked environments.");
          if (request.send !== undefined && scope.client?.access !== "full-access") {
            return yield* denied("This link may not send work from here.");
          }
          return yield* github.answerPeer(request).pipe(
            Effect.mapError(
              (error) =>
                new OrchestratorMcpFailure({
                  code: "orchestration_error",
                  message: error.detail,
                }),
            ),
          );
        }),
      ),
    };
  }),
);
