import { assert, it } from "@effect/vitest";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { DEFAULT_SERVER_SETTINGS, ProjectId, type ServerProvider } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ThreadManagementService from "../../orchestration-v2/ThreadManagementService.ts";
import * as ProviderRegistry from "../../provider/ProviderRegistry.ts";
import * as ServerSettings from "../../serverSettings.ts";
import { abrirChatDeLigacao } from "./ligacao.ts";

it.effect("tries a connection in one new chat without a project", () =>
  Effect.gen(function* () {
    const soltos = ProjectId.make("project:soltos");
    const chats: Array<ProjectId> = [];
    const mensagens: Array<string> = [];
    const fornecedores: Array<string> = [];
    const fornecedor = (instanceId: string, status: string, auth: string) =>
      ({
        instanceId,
        enabled: true,
        installed: true,
        status,
        auth: { status: auth },
      }) as unknown as ServerProvider;
    const layer = Layer.mergeAll(
      Layer.mock(ThreadManagementService.ThreadManagementService)({
        dispatch: (command) =>
          Effect.sync(() => {
            if (command.type === "thread.create") {
              chats.push(command.projectId);
              fornecedores.push(command.modelSelection.instanceId);
            }
            return {} as never;
          }),
        sendToThread: ({ text }) =>
          Effect.sync(() => {
            mensagens.push(text);
            return {} as never;
          }),
      }),
      Layer.mock(ServerSettings.ServerSettingsService)({
        getSettings: Effect.succeed(DEFAULT_SERVER_SETTINGS),
      }),
      Layer.mock(ProviderRegistry.ProviderRegistry)({
        getProviders: Effect.succeed([
          fornecedor("codex", "error", "unauthenticated"),
          fornecedor("claudeAgent", "ready", "authenticated"),
        ]),
      }),
      NodeCrypto.layer,
    );
    const aberto = yield* abrirChatDeLigacao({
      projeto: Effect.succeed({ projectId: soltos }),
      server: "correio",
      label: "Correio",
    }).pipe(Effect.provide(layer));
    assert.equal(aberto.projectId, soltos);
    assert.deepEqual(chats, [soltos]);
    // Nobody picked Codex, and it is signed out.
    assert.deepEqual(fornecedores, ["claudeAgent"]);
    assert.equal(mensagens.length, 1);
    assert.include(mensagens[0], "«correio» (Correio)");
  }),
);
