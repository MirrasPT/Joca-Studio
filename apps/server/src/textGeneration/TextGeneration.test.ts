import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { it } from "@effect/vitest";
import {
  DEFAULT_TEXT_GENERATION_MODEL_BY_PROVIDER,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ModelSelection,
  type ServerProvider,
  TextGenerationError,
} from "@t3tools/contracts";
import type { ProviderInstance } from "@t3tools/provider-core/server/driver";
import { TextGenerationGate } from "@t3tools/provider-core/server/textGenerationMeter";
import type { ManagedServerProvider } from "@t3tools/provider-core/server/snapshot";
import * as TextGenerationOperations from "@t3tools/provider-core/server/textGenerationOperations";
import * as Quiescence from "@t3tools/shared/Quiescence";
import * as TestSourceControlHost from "@t3tools/source-control-testing/TestSourceControlHost";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { expect } from "vite-plus/test";

import * as Calls from "../../testkit/story/Calls.ts";
import * as StubAdapter from "../../testkit/story/StubAdapter.ts";
import * as ProviderInstallationGate from "../provider/ProviderInstallationGate.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as ServerConfig from "../config.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as SourceControlProviderRegistry from "../sourceControl/SourceControlProviderRegistry.ts";
import * as VcsDriverRegistry from "../vcs/VcsDriverRegistry.ts";
import * as VcsProcess from "../vcs/VcsProcess.ts";
import * as TextGeneration from "./TextGeneration.ts";
import * as TextGenerators from "./TextGenerators.ts";
import { layerLedger, layerRealLedger } from "../../testkit/JocaGastoLedger.ts";
import * as JocaGasto from "../joca/gasto/JocaGasto.ts";
import { paradaPeloTeto } from "../joca/gasto/tarefa.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";

const makeStaticSnapshot = (snapshot: ServerProvider): ManagedServerProvider => ({
  resolveMaintenance: () =>
    Effect.succeed({ provider: snapshot.driver, packageName: null, update: null }),
  getSnapshot: Effect.succeed(snapshot),
  refresh: Effect.succeed(snapshot),
  streamChanges: Stream.empty,
  applyUsageLimits: () => Effect.void,
});

const makeTestOrchestrationAdapter = (instanceId: ProviderInstanceId, driver: ProviderDriverKind) =>
  StubAdapter.make({
    key: instanceId,
    config: { driver },
    calls: Calls.make(Quiescence.makeController().tracker),
    turns: new Map(),
  });

const makeRecordingTextGeneration = (
  calls: ModelSelection[],
  replyJson: string,
  options: { readonly investigatesCheckout?: boolean } = {},
) => {
  const runner: TextGenerationOperations.Runner = (request) =>
    Effect.sync(() => {
      calls.push(request.modelSelection);
    }).pipe(Effect.andThen(TextGenerationOperations.decodeJsonReply(request, "Test", replyJson)));
  return TextGenerationOperations.fromRunner(
    "Test",
    options.investigatesCheckout === false
      ? TextGenerationOperations.withoutInvestigation("Test", runner)
      : runner,
  );
};

const layerProviderInstanceRegistry = (instances: ReadonlyArray<ProviderInstance>) =>
  Layer.effect(
    ProviderInstanceRegistry.ProviderInstanceRegistry,
    Effect.map(ProviderInstanceRegistry.ProviderInstanceRegistry, (empty) =>
      ProviderInstanceRegistry.ProviderInstanceRegistry.of({
        ...empty,
        listInstances: Effect.succeed(instances),
        getInstance: (id) =>
          Effect.succeed(instances.find((instance) => instance.instanceId === id)),
      }),
    ),
  ).pipe(Layer.provide(ProviderInstanceRegistry.layerEmpty));

const layerEmptySourceControlRegistry = Layer.effect(
  SourceControlProviderRegistry.SourceControlProviderRegistry,
  SourceControlProviderRegistry.makeWithProviders([]),
).pipe(
  Layer.provide(
    Layer.mergeAll(
      VcsDriverRegistry.layer.pipe(Layer.provide(VcsProcess.layer)),
      TestSourceControlHost.layer(),
      ServerConfig.layerTest(process.cwd(), { prefix: "t3code-text-generation-test-" }),
    ),
  ),
  Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);

const PREFLIGHT_PRIMARY_STATES = [
  "ready",
  "pending",
  "exhausted",
  "not installed",
  "signed out",
  "signed out everywhere",
  "disabled",
  "disabled, thread default model cannot generate text",
  "disabled, fallback disabled for project",
] as const;

it.effect.each(PREFLIGHT_PRIMARY_STATES)("text generation preflight: %s", (primaryState) =>
  Effect.gen(function* () {
    const primary = ProviderInstanceId.make("codex");
    const fallback = ProviderInstanceId.make("claude_work");
    const projectId = ProjectId.make("project-a");
    const selection = {
      instanceId: primary,
      model: "chat-model",
      options: [{ id: "effort", value: "high" }],
    };
    const threadDefault = {
      instanceId: fallback,
      model: "z-ai/glm-5.3-flash",
      options: [{ id: "thinking", value: false }],
    };
    const calls: ModelSelection[] = [];
    const instances: ProviderInstance[] = [primary, fallback].map((instanceId) => {
      const driver = ProviderDriverKind.make(instanceId === primary ? "codex" : "claudeAgent");
      const snapshot: ServerProvider = {
        instanceId,
        driver,
        enabled: true,
        installed: true,
        status: "ready",
        auth: { status: "authenticated" },
        version: null,
        checkedAt: "1970-01-01T00:00:00Z",
        models: [],
        slashCommands: [],
        skills: [],
        ...(primaryState === "pending" && instanceId === primary
          ? { installed: false, status: "warning", auth: { status: "unknown" } }
          : {}),
        ...(primaryState === "not installed" && instanceId === primary
          ? { installed: false, status: "error", auth: { status: "unknown" } }
          : {}),
        ...((primaryState === "signed out" && instanceId === primary) ||
        primaryState === "signed out everywhere"
          ? { status: "error", auth: { status: "unauthenticated" } }
          : {}),
        ...(primaryState === "disabled, thread default model cannot generate text" &&
        instanceId === fallback
          ? {
              models: [
                {
                  slug: threadDefault.model,
                  name: threadDefault.model,
                  isCustom: true,
                  supportsTextGeneration: false,
                  capabilities: null,
                },
              ],
            }
          : {}),
        ...(primaryState.startsWith("disabled") && instanceId === primary
          ? { enabled: false, status: "disabled" }
          : {}),
        ...(primaryState === "exhausted" && instanceId === primary
          ? {
              usageLimits: {
                checkedAt: "1970-01-01T00:00:00Z",
                windows: [{ id: "session", kind: "session", label: "Session", usedPercent: 100 }],
              },
            }
          : {}),
      };
      return {
        instanceId,
        driverKind: driver,
        continuationIdentity: { driverKind: driver, continuationKey: instanceId },
        displayName: undefined,
        enabled: true,
        snapshot: makeStaticSnapshot(snapshot),
        orchestrationAdapter: makeTestOrchestrationAdapter(instanceId, driver),
        textGeneration: makeRecordingTextGeneration(
          calls,
          JSON.stringify({ title: "Generated title" }),
        ),
      };
    });
    const settingsLayer = ServerSettings.layerTest({
      providerInstances: {
        [fallback]: {
          driver: ProviderDriverKind.make("claudeAgent"),
          config: { customModels: [threadDefault.model] },
        },
      },
      defaultModelSelection: threadDefault,
      ...(primaryState === "disabled, fallback disabled for project"
        ? {
            projectSettingsOverrides: {
              [projectId]: { providerInstances: { [fallback]: { enabled: false } } },
            },
          }
        : {}),
    });
    const service = yield* TextGeneration.make.pipe(
      Effect.provide(
        Layer.mergeAll(
          layerProviderInstanceRegistry(instances),
          TextGenerators.layer.pipe(
            Layer.provide(
              Layer.succeed(
                HttpClient.HttpClient,
                HttpClient.make(() => Effect.die("unexpected http request")),
              ),
            ),
            Layer.provide(NodeServices.layer),
            Layer.provide(NodeCrypto.layer),
          ),
          layerEmptySourceControlRegistry,
          ProviderInstallationGate.layer,
        ).pipe(Layer.provideMerge(Layer.mergeAll(settingsLayer, layerLedger(), NodeCrypto.layer))),
      ),
    );
    const generated = yield* service
      .generateThreadTitle({
        cwd: "/tmp",
        message: "hello",
        linkedContext: "",
        modelSelection:
          primaryState === "disabled, thread default model cannot generate text"
            ? threadDefault
            : selection,
        projectId,
      })
      .pipe(Effect.exit);
    if (primaryState === "disabled, fallback disabled for project") {
      expect(Exit.isFailure(generated)).toBe(true);
      expect(calls).toEqual([]);
      return;
    }
    if (primaryState === "signed out everywhere") {
      expect(JSON.stringify(generated)).toContain("is signed in. Sign in to one");
      expect(calls).toEqual([]);
      return;
    }
    expect(generated).toEqual(Exit.succeed({ title: "Generated title" }));
    expect(calls).toEqual([
      primaryState === "ready" || primaryState === "pending"
        ? selection
        : primaryState === "disabled, thread default model cannot generate text"
          ? {
              instanceId: fallback,
              model:
                DEFAULT_TEXT_GENERATION_MODEL_BY_PROVIDER[ProviderDriverKind.make("claudeAgent")],
            }
          : threadDefault,
    ]);
  }),
);

it.effect.each(["openrouter", "opencode"] as const)(
  "a review guide aimed at %s falls back to an agent that can read the checkout",
  (writer) =>
    Effect.gen(function* () {
      const claude = ProviderInstanceId.make("claudeAgent");
      const driver = ProviderDriverKind.make("claudeAgent");
      const calls: ModelSelection[] = [];
      const claudeSnapshot: ServerProvider = {
        instanceId: claude,
        driver,
        enabled: true,
        installed: true,
        status: "ready",
        auth: { status: "authenticated" },
        version: null,
        checkedAt: "1970-01-01T00:00:00Z",
        models: [],
        slashCommands: [],
        skills: [],
      };
      const instance = {
        instanceId: claude,
        driverKind: driver,
        continuationIdentity: { driverKind: driver, continuationKey: claude },
        displayName: undefined,
        enabled: true,
        snapshot: makeStaticSnapshot(claudeSnapshot),
        orchestrationAdapter: makeTestOrchestrationAdapter(claude, driver),
        investigatesCheckout: true,
        textGeneration: makeRecordingTextGeneration(calls, JSON.stringify({ stops: [] })),
      } satisfies ProviderInstance;
      const writerId = ProviderInstanceId.make(writer);
      const openCodeDriver = ProviderDriverKind.make("opencode");
      const openCode = {
        ...instance,
        instanceId: writerId,
        driverKind: openCodeDriver,
        continuationIdentity: { driverKind: openCodeDriver, continuationKey: writerId },
        snapshot: makeStaticSnapshot({
          ...claudeSnapshot,
          instanceId: writerId,
          driver: openCodeDriver,
          supportsTextGeneration: true,
        }),
        orchestrationAdapter: makeTestOrchestrationAdapter(writerId, openCodeDriver),
        investigatesCheckout: false,
        textGeneration: makeRecordingTextGeneration(calls, JSON.stringify({ stops: [] }), {
          investigatesCheckout: false,
        }),
      } satisfies ProviderInstance;
      const serviceWith = (instances: ReadonlyArray<ProviderInstance>) =>
        TextGeneration.make.pipe(
          Effect.provide(
            Layer.mergeAll(
              layerProviderInstanceRegistry(instances),
              TextGenerators.layer.pipe(
                Layer.provide(
                  Layer.succeed(
                    HttpClient.HttpClient,
                    HttpClient.make(() => Effect.die("a text generator cannot investigate")),
                  ),
                ),
                Layer.provide(NodeServices.layer),
                Layer.provide(NodeCrypto.layer),
              ),
              layerEmptySourceControlRegistry,
              ProviderInstallationGate.layer,
            ).pipe(
              Layer.provideMerge(
                ServerSettings.layerTest({
                  textGenerators: {
                    [ProviderInstanceId.make("openrouter")]: {
                      kind: "openaiCompatible",
                      baseUrl: "https://openrouter.test/v1",
                      apiKey: "test-key",
                      enabled: true,
                    },
                  },
                }),
              ),
              Layer.provideMerge(Layer.merge(layerLedger(), NodeCrypto.layer)),
            ),
          ),
        );
      const input = {
        cwd: "/tmp",
        projectCwd: "/tmp",
        number: 1,
        title: "Change",
        description: "",
        baseBranch: "main",
        baseCommit: "abc",
        settledReview: "",
        modelSelection: { instanceId: writerId, model: "some/model" },
      };
      const writers = writer === "opencode" ? [openCode] : [];
      yield* (yield* serviceWith([...writers, instance])).generateReviewGuide(input);
      expect(calls.map((selection) => selection.instanceId)).toEqual([claude]);

      // With no agent ready, it says what is missing instead of calling the selected writer.
      const failure = yield* Effect.flip((yield* serviceWith(writers)).generateReviewGuide(input));
      expect(failure.detail).toMatch(
        /^Review guides need a coding agent that can read the checkout/,
      );
    }),
);

it.effect(
  "a model paid by key stops at the cap: titles move to a plan, dictation stays as said",
  () =>
    Effect.gen(function* () {
      const claude = ProviderInstanceId.make("claudeAgent");
      const driver = ProviderDriverKind.make("claudeAgent");
      const router = ProviderInstanceId.make("router");
      const onPlan: ModelSelection[] = [];
      const instance = {
        instanceId: claude,
        driverKind: driver,
        continuationIdentity: { driverKind: driver, continuationKey: claude },
        displayName: undefined,
        enabled: true,
        snapshot: makeStaticSnapshot({
          instanceId: claude,
          driver,
          enabled: true,
          installed: true,
          status: "ready",
          auth: { status: "authenticated", type: "max" },
          version: null,
          checkedAt: "1970-01-01T00:00:00Z",
          models: [],
          slashCommands: [],
          skills: [],
        }),
        orchestrationAdapter: makeTestOrchestrationAdapter(claude, driver),
        textGeneration: makeRecordingTextGeneration(onPlan, '{"title":"From the plan"}'),
      } satisfies ProviderInstance;
      let paidCalls = 0;
      const layerHttp = Layer.succeed(
        HttpClient.HttpClient,
        HttpClient.make((request) =>
          Effect.sync(() => {
            paidCalls += 1;
            return HttpClientResponse.fromWeb(
              request,
              Response.json({
                choices: [{ message: { content: '{"title":"From the key"}' } }],
                usage: { prompt_tokens: 4_000, completion_tokens: 1_000 },
              }),
            );
          }),
        ),
      );
      yield* Effect.gen(function* () {
        const service = yield* TextGeneration.make;
        const gasto = yield* JocaGasto.JocaGasto;
        yield* gasto.setBudget({
          budget: { currency: "USD", minorUnits: 2, action: "fallback" },
          baseRevision: 0,
        });
        const modelSelection = { instanceId: router, model: "acme/small" };
        const title = service.generateThreadTitle({
          cwd: process.cwd(),
          message: "Fix the login",
          modelSelection,
        });
        expect(yield* title).toMatchObject({ title: "From the key" });
        expect(yield* title).toMatchObject({ title: "From the plan" });
        expect(onPlan).toHaveLength(1);
        const cleaning = yield* Effect.flip(
          service.generateTranscriptionPostProcessing({
            cwd: process.cwd(),
            prompt: "Clean this.",
            modelSelection,
          }),
        );
        expect(paradaPeloTeto(cleaning)).toBe(true);
        expect(paidCalls).toBe(1);

        const { paid, plan, buckets } = yield* gasto.summary({ groupBy: "feature" });
        expect(buckets.map(({ key }) => key)).toEqual(["texts"]);
        expect(paid).toMatchObject({
          records: 1,
          inputTokens: 4_000,
          outputTokens: 1_000,
          estimatedCostRecords: 1,
          byCurrency: [{ currency: "USD", minorUnits: 2 }],
        });
        expect(plan.records).toBe(1);
      }).pipe(
        Effect.provide(
          Layer.mergeAll(
            layerProviderInstanceRegistry([instance]),
            TextGenerators.layer.pipe(
              Layer.provide(layerHttp),
              Layer.provide(NodeServices.layer),
              Layer.provide(NodeCrypto.layer),
            ),
            layerEmptySourceControlRegistry,
            ProviderInstallationGate.layer,
          ).pipe(
            // $1 and $12 per million tokens: this title costs 1.6 cents.
            Layer.provideMerge(
              layerRealLedger({ prices: { "acme/small": { input: 1, output: 12 } } }),
            ),
            Layer.provideMerge(
              Layer.mergeAll(
                ServerSettings.layerTest({
                  textGenerators: {
                    [router]: {
                      kind: "openaiCompatible",
                      baseUrl: "https://router.test/v1",
                      apiKey: "test-key",
                      enabled: true,
                    },
                  },
                }),
                SqlitePersistence.layerMemory,
                NodeCrypto.layer,
              ),
            ),
          ),
        ),
      );
    }),
);

it.effect("holds a model only its provider says is paid by key, before it is sent", () =>
  Effect.gen(function* () {
    // Its own sign-in says nothing of who pays, as with OpenCode and Pi.
    const opencode = ProviderInstanceId.make("opencode");
    const driver = ProviderDriverKind.make("opencode");
    let sent = 0;
    const instance = {
      instanceId: opencode,
      driverKind: driver,
      continuationIdentity: { driverKind: driver, continuationKey: opencode },
      displayName: undefined,
      enabled: true,
      snapshot: makeStaticSnapshot({
        instanceId: opencode,
        driver,
        enabled: true,
        installed: true,
        status: "ready",
        auth: { status: "authenticated", type: "opencode" },
        version: null,
        checkedAt: "1970-01-01T00:00:00Z",
        models: [],
        slashCommands: [],
        skills: [],
      }),
      orchestrationAdapter: makeTestOrchestrationAdapter(opencode, driver),
      textGeneration: {
        ...makeRecordingTextGeneration([], "{}"),
        generateThreadTitle: () =>
          Effect.gen(function* () {
            if (!(yield* (yield* TextGenerationGate)("key"))) {
              return yield* new TextGenerationError({
                operation: "generateThreadTitle",
                detail: "No room.",
              });
            }
            sent += 1;
            return { title: "Sent" };
          }),
      },
    } satisfies ProviderInstance;
    yield* Effect.gen(function* () {
      const service = yield* TextGeneration.make;
      const gasto = yield* JocaGasto.JocaGasto;
      const title = service.generateThreadTitle({
        cwd: process.cwd(),
        message: "Fix the login",
        modelSelection: { instanceId: opencode, model: "openai/gpt-5" },
      });
      yield* gasto.setBudget({
        budget: { currency: "USD", minorUnits: 100, action: "stop" },
        baseRevision: 0,
      });
      expect(yield* title).toMatchObject({ title: "Sent" });
      expect((yield* gasto.summary({})).paid.records).toBe(1);

      const { budget } = yield* gasto.summary({});
      yield* gasto.setBudget({
        budget: { currency: "USD", minorUnits: 0, action: "stop" },
        baseRevision: budget.revision,
      });
      expect(paradaPeloTeto(yield* Effect.flip(title))).toBe(true);
      expect(sent).toBe(1);
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          layerProviderInstanceRegistry([instance]),
          TextGenerators.layer.pipe(
            Layer.provide(
              Layer.succeed(
                HttpClient.HttpClient,
                HttpClient.make(() => Effect.die("no key-based generator here")),
              ),
            ),
            Layer.provide(NodeServices.layer),
            Layer.provide(NodeCrypto.layer),
          ),
          layerEmptySourceControlRegistry,
          ProviderInstallationGate.layer,
        ).pipe(
          Layer.provideMerge(layerRealLedger()),
          Layer.provideMerge(
            Layer.mergeAll(
              ServerSettings.layerTest({}),
              SqlitePersistence.layerMemory,
              NodeCrypto.layer,
            ),
          ),
        ),
      ),
    );
  }),
);
