import { assert, it } from "@effect/vitest";
import { EnvironmentId, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import * as McpInvocationContext from "../../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../../mcp/McpToolAccess.ts";
import { liveThreadShell } from "../../mcp/McpToolAccess.testkit.ts";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import * as JocaMemoria from "../assistente/memoria/JocaMemoria.ts";
import { bancada } from "./bancada.testkit.ts";
import * as JocaGestao from "./gestao.ts";
import * as JocaAssistentes from "./JocaAssistentes.ts";
import { handlersLayer, toolkit } from "./mcp.ts";
import * as JocaSkills from "./skills.ts";

const threadId = ThreadId.make("thread:owner");
const comBancada = Effect.provide(
  Layer.mergeAll(JocaGestao.layer, JocaAssistentes.layer, JocaSkills.layer, JocaMemoria.layer).pipe(
    Layer.provideMerge(bancada()),
  ),
);

interface Resposta {
  readonly code?: string;
  readonly created?: boolean;
  readonly assistant: { readonly id: string; readonly name: string; readonly image: unknown };
  readonly assistants: ReadonlyArray<{ readonly name: string }>;
  readonly instructions: { readonly text: string; readonly revision: string };
}

const call = (
  name: "joca_assistants_read" | "joca_assistant_save",
  params: unknown,
  scope: { readonly jocaRotina?: true; readonly jocaBot?: true } = {},
) =>
  Effect.gen(function* () {
    const tools = yield* toolkit;
    return yield* tools.handle(name, params as never).pipe(
      Stream.unwrap,
      Stream.runCollect,
      Effect.map((parts) => parts.at(-1)?.result as unknown as Resposta),
    );
  }).pipe(
    Effect.provide(
      Layer.mergeAll(
        McpToolAccess.HandlersLayer.layer(handlersLayer),
        Layer.succeed(McpInvocationContext.McpInvocationContext, {
          environmentId: EnvironmentId.make("environment:here"),
          requestNamespace: "provider:owner",
          thread: {
            threadId,
            providerSessionId: "provider:owner",
            providerInstanceId: ProviderInstanceId.make("codex"),
          },
          client: undefined,
          capabilities: new Set(["orchestration" as const]),
          issuedAt: 0,
          ...scope,
        }),
        Layer.succeed(ThreadManagement.ThreadManagementService, {
          getThreadShell: () => Effect.succeed(liveThreadShell(threadId)),
        } as unknown as ThreadManagement.ThreadManagementService["Service"]),
      ),
    ),
  );

it.live("a chat creates an assistant and changes it later", () =>
  Effect.gen(function* () {
    const { created, assistant } = yield* call("joca_assistant_save", {
      name: "Bia",
      instructions: "Trata das encomendas.",
      icon: "calendar-days",
    });
    assert.isTrue(created);
    assert.deepInclude(assistant, {
      name: "Bia",
      image: { kind: "icon", name: "calendar-days" },
    });
    const again = yield* call("joca_assistant_save", { name: "bia", instructions: "Outra." });
    assert.strictEqual(again.code, "invalid_request");

    const read = yield* call("joca_assistants_read", { assistantId: assistant.id });
    assert.include(read.instructions.text, "Trata das encomendas.");
    const blind = yield* call("joca_assistant_save", {
      assistantId: assistant.id,
      instructions: "Trata das faturas.",
    });
    assert.strictEqual(blind.code, "invalid_request");
    const changed = yield* call("joca_assistant_save", {
      assistantId: assistant.id,
      name: "Beatriz",
      instructions: "Trata das faturas.",
      instructionsRevision: read.instructions.revision,
      icon: null,
    });
    assert.isFalse(changed.created);
    assert.deepInclude(changed.assistant, { name: "Beatriz", image: null });
    const after = yield* call("joca_assistants_read", { assistantId: assistant.id });
    assert.include(after.instructions.text, "Trata das faturas.");
    const late = yield* call("joca_assistant_save", {
      assistantId: assistant.id,
      instructions: "Por cima.",
      instructionsRevision: read.instructions.revision,
    });
    assert.strictEqual(late.code, "invalid_request");
  }).pipe(comBancada),
);

it.live("a routine or a bot creates no assistant", () =>
  Effect.gen(function* () {
    for (const scope of [{ jocaRotina: true }, { jocaBot: true }] as const) {
      const refused = yield* call(
        "joca_assistant_save",
        { name: "Bia", instructions: "Trata das encomendas." },
        scope,
      );
      assert.strictEqual(refused.code, "capability_denied");
    }
    assert.lengthOf((yield* call("joca_assistants_read", {})).assistants, 0);
  }).pipe(comBancada),
);
