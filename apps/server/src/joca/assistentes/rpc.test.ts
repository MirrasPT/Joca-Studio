import {
  AssistantId,
  AuthAccessReadScope,
  type AuthEnvironmentScope,
  AuthOrchestrationReadScope,
  type EnvironmentAuthorizationError,
  type RpcScopeAuthorization,
  ThreadId,
  WS_METHODS,
  WsRpcGroup,
} from "@t3tools/contracts";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { FetchHttpClient } from "effect/http";
import * as Stream from "effect/Stream";
import type * as Rpc from "effect/rpc/Rpc";
import type * as RpcGroup from "effect/rpc/RpcGroup";
import * as RpcTest from "effect/rpc/RpcTest";

import * as RpcAuthorization from "../../auth/RpcAuthorization.ts";
import * as JocaAvisos from "../assistente/rotinas/avisos/JocaAvisos.ts";
import * as bots from "../bots/rpc.ts";
import * as JocaPermissoes from "../permissoes/JocaPermissoes.ts";
import * as permissoes from "../permissoes/rpc.ts";
import * as rotinas from "../rotinas/rpc.ts";
import { bancada } from "./bancada.testkit.ts";
import * as assistentes from "./rpc.ts";

const assistantId = AssistantId.make("0d9c1a52-8f0e-4b6e-9d53-5b1f6f0a7c11");
const requests = {
  [WS_METHODS.jocaAssistantsSubscribe]: {},
  [WS_METHODS.jocaAssistantCreate]: { requestId: assistantId, name: "Bia", instructions: "" },
  [WS_METHODS.jocaAssistantUpdate]: { assistantId, baseRevision: 1, patch: {} },
  [WS_METHODS.jocaAssistantImageSet]: { assistantId, image: null },
  [WS_METHODS.jocaAssistantDelete]: { assistantId, confirmName: "Bia" },
  [WS_METHODS.jocaAssistantImportRetry]: {},
  [WS_METHODS.jocaAssistantImportEnd]: { decision: "accept" },
  [WS_METHODS.jocaAssistantSkillsRead]: { assistantId },
  [WS_METHODS.jocaAssistantSkillsSet]: { assistantId },
  [WS_METHODS.jocaPermissionsSubscribe]: {},
  [WS_METHODS.jocaPermissionDecide]: { requestId: "r", decision: "once" },
  [WS_METHODS.jocaRequestRead]: { requestId: "r" },
  [WS_METHODS.jocaPermissionSet]: {
    assistantId,
    capability: "send",
    target: "email",
    effect: "ask",
  },
  [WS_METHODS.jocaChatPermissionRemove]: { id: "g" },
  [WS_METHODS.jocaChatYoloSet]: { threadId: ThreadId.make("t"), on: true },
  [WS_METHODS.jocaAssistantsSuspend]: { suspended: true },
  [WS_METHODS.jocaBotPromote]: { threadId: ThreadId.make("t"), requestId: "r" },
  [WS_METHODS.jocaRoutineMissedDecide]: {
    taskId: "task",
    firstDueAt: "2026-12-01T10:00:00.000Z",
    decision: "run",
  },
} as const;
type Method = keyof typeof requests;

type AnyTag = RpcGroup.Rpcs<typeof WsRpcGroup>["_tag"];
const others = [...WsRpcGroup.requests.keys()].filter(
  (tag): tag is Exclude<AnyTag, Method> => !Object.hasOwn(requests, tag),
);
const group = WsRpcGroup.omit(...others) as unknown as RpcGroup.RpcGroup<
  Rpc.AddMiddleware<
    Extract<RpcGroup.Rpcs<typeof WsRpcGroup>, { readonly _tag: Method }>,
    typeof RpcScopeAuthorization
  >
>;
const handlers = group
  .toLayer(
    Effect.gen(function* () {
      return {
        ...(yield* assistentes.handlers),
        ...(yield* permissoes.handlers("aparelho")),
        ...(yield* bots.handlers),
        ...(yield* rotinas.handlers),
      };
    }),
  )
  .pipe(
    Layer.provide(Layer.merge(assistentes.services, rotinas.services)),
    // Its own suite covers it; here only the refusal, which happens before any handler runs.
    Layer.provide(Layer.succeed(JocaPermissoes.JocaPermissoes, {} as never)),
    Layer.provide(Layer.succeed(JocaAvisos.JocaAvisos, {} as never)),
    Layer.provide(bancada()),
    Layer.provide(FetchHttpClient.layer),
  );
// The layers stay open with the test: the handlers read the database after this returns.
const connect = Effect.fn("connect")(function* (scope: AuthEnvironmentScope) {
  const context = yield* Layer.build(Layer.merge(handlers, RpcAuthorization.layer([scope])));
  return yield* RpcTest.makeClient(group).pipe(Effect.provideContext(context));
});

it.effect("refuses every new method to a session without its scope", () =>
  Effect.gen(function* () {
    const outsider: unknown = yield* connect(AuthAccessReadScope);
    const calls = outsider as Record<
      string,
      (input: unknown) => Effect.Effect<void, EnvironmentAuthorizationError>
    >;
    const subscriptions = outsider as Record<
      string,
      (input: unknown) => Stream.Stream<unknown, EnvironmentAuthorizationError>
    >;
    for (const [method, input] of Object.entries(requests)) {
      const error = yield* Effect.flip(
        method.endsWith("Subscribe")
          ? Stream.runDrain(subscriptions[method]!(input))
          : calls[method]!(input),
      );
      assert.propertyVal(error, "_tag", "EnvironmentAuthorizationError", method);
    }
  }).pipe(Effect.scoped),
);

it.effect("a new install answers with no assistants", () =>
  Effect.gen(function* () {
    const reader = yield* connect(AuthOrchestrationReadScope);
    const first = yield* Stream.runHead(reader[WS_METHODS.jocaAssistantsSubscribe]({}));
    assert.deepEqual(Option.getOrThrow(first), {
      assistants: [],
      suspendedAt: null,
      import: null,
      databaseCopy: null,
    });
  }).pipe(Effect.scoped),
);
