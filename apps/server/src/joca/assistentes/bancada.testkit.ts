// oxlint-disable effecttsgo/node-builtin-import -- only Node's removal waits for a folder still held.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  type OrchestrationV2ProviderCapabilities,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as McpToolkitSupport from "../../../testkit/McpToolkitSupport.ts";
import * as ServerConfig from "../../config.ts";
import { CodexProviderCapabilities } from "../../orchestration-v2/Adapters/CodexAdapterSupport.ts";
import * as ProviderAdapterRegistry from "../../orchestration-v2/ProviderAdapterRegistry.ts";
import * as SqlitePersistence from "../../persistence/Sqlite.ts";
import * as ProviderRegistryMock from "../../provider/testUtils/providerRegistryMock.ts";

export const FORNECEDORES = ["claudeAgent", "codex", "antigravity"] as const;

/**
 * Windows holds an assistant's folder for a moment after Git leaves it, and the removal of the
 * temporary folder does not wait: the assistants' folders go first, insisting.
 */
const arrumar = Layer.effectDiscard(
  Effect.gen(function* () {
    const { baseDir } = yield* ServerConfig.ServerConfig;
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        try {
          NodeFS.rmSync(NodePath.join(baseDir, "assistentes"), {
            recursive: true,
            force: true,
            maxRetries: 20,
            retryDelay: 100,
          });
        } catch {
          // The removal of the whole temporary folder says what is wrong.
        }
      }),
    );
  }),
);

/**
 * The server's real services over an empty database and a folder of its own. The agents are
 * scripted: `turns` gets what each one was sent.
 */
export const bancada = (
  options: {
    readonly turns?: Array<McpToolkitSupport.ScriptedStartedTurn>;
    readonly runEffectWorker?: boolean;
    readonly capabilities?: OrchestrationV2ProviderCapabilities;
    /** The same file for two of these is one server before and after a restart. */
    readonly databasePath?: string;
    readonly providers?: ReadonlyArray<ServerProvider>;
  } = {},
) => {
  const base = McpToolkitSupport.makeMcpTestBaseLayer({
    prefix: "joca-assistentes-",
    name: "assistentes",
    sharedFolders: true,
    ...(options.providers === undefined
      ? {}
      : { providerRegistry: ProviderRegistryMock.layer(options.providers) }),
    ...(options.databasePath === undefined
      ? { runEffectWorker: options.runEffectWorker ?? false }
      : {
          databaseLayer: SqlitePersistence.layerFromPath(options.databasePath).pipe(
            Layer.provide(NodeServices.layer),
          ),
          recoverOnStartup: true,
        }),
    // Off until the person turns it on; its chats would start on another agent.
    settings: {
      providerInstances: {
        [ProviderInstanceId.make("antigravity")]: {
          driver: ProviderDriverKind.make("antigravity"),
          enabled: true,
        },
      },
    },
    adapterRegistry: ProviderAdapterRegistry.layerFromAdapters(
      FORNECEDORES.map((driver) =>
        McpToolkitSupport.makeScriptedProviderAdapter({
          instanceId: ProviderInstanceId.make(driver),
          driver: ProviderDriverKind.make(driver),
          model: "test",
          cwd: process.cwd(),
          capabilities: options.capabilities ?? CodexProviderCapabilities,
          turns: options.turns ?? [],
        }),
      ),
    ),
  });
  return arrumar.pipe(Layer.provideMerge(base));
};
