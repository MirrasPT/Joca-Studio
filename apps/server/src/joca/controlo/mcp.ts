// `joca_computer_session`: o agente escolhe como usa o computador («À parte» ou
// «Em conjunto») e larga-o quando acaba. A escolha do dono na janela pequena vale mais do que a dele.
import {
  JocaComputerSessionInput,
  JocaComputerSessionResult,
  OrchestratorMcpFailure,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as McpInvocationContext from "../../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../../mcp/McpToolAccess.ts";
import * as ThreadManagementService from "../../orchestration-v2/ThreadManagementService.ts";
import { ServerSettingsService } from "../../serverSettings.ts";
import { makeChatDoControlo } from "./chat.ts";
import * as JocaControlo from "./JocaControlo.ts";

const JocaComputerSessionTool = Tool.make("joca_computer_session", {
  description:
    "Take or give back the user's computer. open or switch the mode; close gives it back and takes your drawings down. computer_act opens it by itself.",
  parameters: JocaComputerSessionInput,
  success: JocaComputerSessionResult,
  failure: OrchestratorMcpFailure,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    ServerSettingsService,
  ],
})
  .annotate(Tool.Title, "Choose how to use the computer")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

export const toolkit = Toolkit.make(JocaComputerSessionTool);

const fail = (code: OrchestratorMcpFailure["code"], message: string) =>
  new OrchestratorMcpFailure({ code, message });

export const handlersLayer = McpToolAccess.toLayer(
  toolkit,
  Effect.gen(function* () {
    const control = yield* JocaControlo.JocaControlo;
    const settings = yield* ServerSettingsService;
    const chat = yield* makeChatDoControlo;

    return {
      joca_computer_session: McpToolAccess.actsAsCaller((input) =>
        Effect.gen(function* () {
          const { threadId, name } = yield* chat;
          if (input.action === "close") {
            yield* control.close(threadId);
            return { text: "You gave the computer back." };
          }
          if (input.action === "switch" && input.mode === undefined) {
            return yield* fail("invalid_request", "switch needs the mode.");
          }
          const current = yield* settings.getSettings.pipe(
            Effect.mapError(() => fail("orchestration_error", "Could not read the settings.")),
          );
          if (!current.jocaComputerUseEnabled) {
            return yield* fail(
              "capability_denied",
              "Computer use is turned off in Settings → Machines and phone → Computer use.",
            );
          }
          yield* control.start;
          const mode = yield* control.open(threadId, name, input.mode);
          const text =
            input.mode === undefined || mode === input.mode
              ? `The computer is yours in ${mode} mode.`
              : `Asked. You stay in ${mode} mode until the user presses Together in the small window on their screen. The request leaves their screen when your turn ends.`;
          return {
            mode,
            text: (yield* control.askExpired(threadId))
              ? `${JocaControlo.PEDIDO_EXPIRADO} ${text}`
              : text,
          };
        }),
      ),
    };
  }),
);
