// JOCA: REG — o travão das regras pelo caminho real do `/mcp` (toolkitRegistration).
import { afterEach, assert, describe, it } from "@effect/vitest";
import {
  EnvironmentId,
  OrchestratorMcpFailure,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import { McpSchema, McpServer, Tool, Toolkit } from "effect/ai";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import * as McpHttpServer from "../../../../mcp/McpHttpServer.ts";
import * as McpInvocationContext from "../../../../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../../../../mcp/McpToolAccess.ts";
import type { VereditoDoTravao } from "../tipos.ts";
import { definirTravaoDasRegras } from "./travaoRegisto.ts";

const PullRequestCreate = Tool.make("pull_request_create", {
  parameters: Schema.Struct({ title: Schema.String }),
  success: Schema.Struct({ created: Schema.Boolean }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [McpInvocationContext.McpInvocationContext],
});
const SpyToolkit = Toolkit.make(PullRequestCreate);

const threadId = ThreadId.make("thread:joca");
const scope: McpInvocationContext.McpInvocationScope = {
  environmentId: EnvironmentId.make("environment"),
  requestNamespace: "thread:joca",
  thread: {
    threadId,
    providerSessionId: "sessao",
    providerInstanceId: ProviderInstanceId.make("codex"),
  },
  client: undefined,
  capabilities: new Set(),
  issuedAt: 0,
};
const mcpClient = McpSchema.McpServerClient.of({
  clientId: 1,
  protocolVersion: "2025-06-18",
  clientCapabilities: {},
  clientInfo: { name: "joca-reg", version: "1" },
  initializePayload: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "joca-reg", version: "1" },
  },
  getClient: Effect.die("unused"),
});

const chamar = () => {
  let chamadas = 0;
  const handlers = McpToolAccess.toLayer(SpyToolkit, {
    pull_request_create: McpToolAccess.reads(() =>
      Effect.sync(() => {
        chamadas += 1;
        return { created: true };
      }),
    ),
  });
  return McpServer.McpServer.pipe(
    Effect.flatMap((server) =>
      server.callTool({ name: "pull_request_create", arguments: { title: "Nova versão" } }),
    ),
    Effect.provideService(McpInvocationContext.McpInvocationContext, scope),
    Effect.provideService(McpSchema.McpServerClient, mcpClient),
    Effect.provide(
      McpHttpServer.toolkitRegistration(SpyToolkit, handlers).pipe(
        Layer.provideMerge(McpHttpServer.layerInProcessMcpServer),
      ),
    ),
    Effect.map((resultado) => ({ resultado, chamadas })),
  );
};

const comTravao = (veredito: VereditoDoTravao) =>
  definirTravaoDasRegras({
    decidir: () => Promise.resolve(veredito),
    observar: () => undefined,
    pedirAoDono: () => Promise.resolve(veredito),
    acabou: () => Promise.resolve(),
  });

afterEach(() => definirTravaoDasRegras(undefined));

describe("JOCA's rules on Joca Studio's /mcp tools", () => {
  it.effect.each([
    { _tag: "Pedir", motivo: "Esta ação precisa do OK do dono.", noticeId: "n1" } as const,
    { _tag: "Bloquear", motivo: "O dono bloqueou «publicar» nas regras do JOCA." } as const,
  ])("never runs pull_request_create on $_tag", (veredito) =>
    Effect.gen(function* () {
      comTravao(veredito);
      const { resultado, chamadas } = yield* chamar();
      assert.strictEqual(chamadas, 0);
      assert.isTrue(resultado.isError);
      assert.deepStrictEqual(resultado.content, [{ type: "text", text: veredito.motivo }]);
    }),
  );

  it.effect("runs it once on Permitir", () =>
    Effect.gen(function* () {
      comTravao({ _tag: "Permitir" });
      const { resultado, chamadas } = yield* chamar();
      assert.strictEqual(chamadas, 1);
      assert.notStrictEqual(resultado.isError, true);
    }),
  );

  it.effect("behaves as T3 without a registered brake", () =>
    Effect.gen(function* () {
      const { resultado, chamadas } = yield* chamar();
      assert.strictEqual(chamadas, 1);
      assert.notStrictEqual(resultado.isError, true);
    }),
  );
});
