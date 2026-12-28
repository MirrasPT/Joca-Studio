import { assert, it } from "@effect/vitest";
import { AssistantId, EnvironmentId, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import type * as McpInvocationContext from "../../mcp/McpInvocationContext.ts";
import { comAssistenteConfirmado } from "./remetente.ts";

const aqui = EnvironmentId.make("env-aqui");
const portatil = EnvironmentId.make("env-portatil");
const terceira = EnvironmentId.make("env-terceira");
const a = AssistantId.make("assistant-a");
const b = AssistantId.make("assistant-b");
const bot = ThreadId.make("bot-no-portatil");

it.effect(
  "a linked machine speaks only for assistants that live on it, or that sent it a bot",
  () =>
    Effect.gen(function* () {
      const quem = (id: AssistantId, environmentId: EnvironmentId, threadId: ThreadId) =>
        comAssistenteConfirmado(
          {
            environmentId: aqui,
            client: {
              linked: true,
              senderThread: { environmentId: portatil, threadId, title: "" },
              senderAssistant: { id, environmentId },
            },
          } as McpInvocationContext.McpInvocationScope,
          Option.some({
            donoDoFio: () =>
              Effect.succeed({
                tipo: "assistente",
                assistantId: a,
                environmentId: null,
                papel: "main",
              }),
          }),
          Option.some({
            falou: () => Effect.succeed(false),
            listar: Effect.succeed([
              {
                environmentId: portatil,
                threadId: bot,
                launcherThreadId: ThreadId.make("chat-a"),
                title: "",
                ofAssistant: true,
                changedAt: "2026-12-23T00:00:00.000Z",
              },
            ]),
          }),
        ).pipe(
          Effect.map(({ client }) => {
            assert.deepEqual(client?.senderThread?.assistant, client?.senderAssistant);
            return client?.senderAssistant?.id;
          }),
        );
      const outroChat = ThreadId.make("outro-chat");
      assert.strictEqual(yield* quem(b, portatil, outroChat), b);
      assert.strictEqual(yield* quem(a, aqui, bot), a);
      assert.isNull(yield* quem(a, aqui, outroChat));
      assert.isNull(yield* quem(b, aqui, bot));
      assert.isNull(yield* quem(b, terceira, outroChat));
    }),
);
