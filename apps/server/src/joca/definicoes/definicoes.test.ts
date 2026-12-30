import { assert, it } from "@effect/vitest";
import {
  AssistantId,
  EnvironmentId,
  JOCA_SETTING_ORIGINS,
  JOCA_TALK_MACHINE_ENTRIES,
  type JocaNoticeAction,
  JocaPersonEntries,
  jocaPersonValue,
  KeybindingsConfigError,
  type KeybindingShortcut,
  ProviderInstanceId,
  type ServerRemoveKeybindingInput,
  type ServerUpsertKeybindingInput,
  ThreadId,
} from "@t3tools/contracts";
import {
  compileResolvedKeybindingsConfig,
  DEFAULT_RESOLVED_KEYBINDINGS,
} from "@t3tools/shared/keybindings";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { HttpClient } from "effect/http";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import * as Keybindings from "../../keybindings.ts";
import * as McpInvocationContext from "../../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../../mcp/McpToolAccess.ts";
import { liveThreadShell } from "../../mcp/McpToolAccess.testkit.ts";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import * as ServerConfig from "../../config.ts";
import * as ServerSettings from "../../serverSettings.ts";
import * as JocaAvisos from "../assistente/rotinas/avisos/JocaAvisos.ts";
import * as JocaAtalhoGlobal from "./JocaAtalhoGlobal.ts";
import { handlersLayer, toolkit } from "./mcp.ts";
import { putPersonEntries } from "./preferencias.ts";

const threadId = ThreadId.make("thread:owner");
const at = (minute: number) => `2026-12-22T10:0${minute}:00.000Z`;
const entry = (value: unknown, revision: number, minute = 0): JocaPersonEntries[string] => ({
  value: value === null ? null : JSON.stringify(value),
  revision,
  updatedAt: at(minute),
});

const call = (
  name: "joca_settings_read" | "joca_settings_update",
  params: unknown,
  scope: {
    readonly subagent?: true;
    readonly jocaRotina?: true;
    readonly jocaBot?: true;
    readonly runtimeMode?: "approval-required";
  } = {},
) =>
  Effect.gen(function* () {
    const tools = yield* toolkit;
    return yield* tools.handle(name, params as never).pipe(
      Stream.unwrap,
      Stream.runCollect,
      Effect.map((parts) => parts.at(-1)?.result as unknown),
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
            ...(scope.subagent ? { subagent: true } : {}),
          },
          client: undefined,
          capabilities: new Set(["orchestration" as const]),
          issuedAt: 0,
          ...(scope.jocaRotina ? { jocaRotina: true } : {}),
          ...(scope.jocaBot ? { jocaBot: true } : {}),
        }),
        Layer.succeed(ThreadManagement.ThreadManagementService, {
          getThreadShell: () =>
            Effect.succeed({
              ...liveThreadShell(threadId),
              ...(scope.runtimeMode ? { runtimeMode: scope.runtimeMode } : {}),
            }),
        } as unknown as ThreadManagement.ThreadManagementService["Service"]),
      ),
    ),
  );

/** Shortcuts kept in memory, with the add, replace and remove the real file has. */
const keybindings = Layer.sync(Keybindings.Keybindings, () => {
  let rules = DEFAULT_RESOLVED_KEYBINDINGS;
  const state = () => ({ keybindings: rules, issues: [] });
  const without = (target: ServerRemoveKeybindingInput) => {
    const [gone] = compileResolvedKeybindingsConfig([target]);
    return rules.filter(
      (rule) =>
        rule.command !== target.command ||
        JSON.stringify(rule.shortcut) !== JSON.stringify(gone?.shortcut),
    );
  };
  return {
    getSnapshot: Effect.sync(state),
    upsertKeybindingRule: ({ replace, ...rule }: ServerUpsertKeybindingInput) =>
      Effect.sync(() => {
        if (replace !== undefined) rules = without(replace);
        rules = [...rules, ...compileResolvedKeybindingsConfig([rule])];
        return state();
      }),
    removeKeybindingRule: (target: ServerRemoveKeybindingInput) =>
      Effect.sync(() => {
        rules = without(target);
        return state();
      }),
  } as unknown as Keybindings.Keybindings["Service"];
});

const machine = () =>
  Layer.mergeAll(
    ServerSettings.ServerSettingsService.layerTest(),
    keybindings,
    JocaAtalhoGlobal.layer,
  );
const stored = ServerSettings.ServerSettingsService.pipe(
  Effect.flatMap((settings) => settings.getSettings),
  Effect.map(({ jocaPerson }) => jocaPerson),
);

it.effect("keeps the newest choice, however late the older one arrives", () =>
  Effect.gen(function* () {
    yield* putPersonEntries({ chatWidth: entry("wide", 3, 1), language: entry("pt", 1) });
    yield* putPersonEntries({ chatWidth: entry("full", 2, 5), language: entry(null, 2) });
    const { entries } = yield* putPersonEntries({ chatWidth: entry("full", 3, 2) });
    assert.strictEqual(jocaPersonValue(entries, "chatWidth"), "full");
    // Going back to the start is a choice too: the older language does not come back.
    yield* putPersonEntries({ language: entry("pt", 1) });
    assert.strictEqual(jocaPersonValue(yield* stored, "language"), "system");
  }).pipe(Effect.provide(machine())),
);

it.effect("refuses what it does not know and keeps the rest", () =>
  Effect.gen(function* () {
    const { entries, refused } = yield* putPersonEntries({
      telemetryTier: entry("full", 1),
      chatWidth: entry("enormous", 1),
      wordWrap: entry(false, 1),
    });
    assert.deepStrictEqual([...refused].sort(), ["chatWidth", "telemetryTier"]);
    assert.deepStrictEqual(Object.keys(entries), ["wordWrap"]);
  }).pipe(Effect.provide(machine())),
);

it.effect("refuses versions per element where there is no list, or too many of them", () =>
  Effect.gen(function* () {
    const version = { revision: 1, updatedAt: at(0) };
    const { entries, refused } = yield* putPersonEntries({
      chatWidth: { ...entry("wide", 1), items: { wide: version } },
      jocaMutedProjects: { ...entry(["shop"], 1), items: { shop: version } },
    });
    assert.deepStrictEqual(refused, ["chatWidth"]);
    assert.deepStrictEqual(Object.keys(entries), ["jocaMutedProjects"]);
    const many = Object.fromEntries(Array.from({ length: 2_001 }, (_, id) => [id, version]));
    const isEntries = Schema.is(JocaPersonEntries);
    assert.isTrue(isEntries({ jocaMutedProjects: entries.jocaMutedProjects }));
    assert.isFalse(isEntries({ jocaMutedProjects: { ...entry([], 1), items: many } }));
  }).pipe(Effect.provide(machine())),
);

it.effect("changes a preference from the chat and says what it was", () =>
  Effect.gen(function* () {
    const changed = yield* call("joca_settings_update", {
      changes: [{ key: "chatWidth", value: "wide" }],
    });
    assert.deepStrictEqual(changed, {
      changed: [
        {
          key: "chatWidth",
          about: "Width of the chat column",
          before: "comfortable",
          after: "wide",
        },
      ],
    });
    const undone = (yield* call("joca_settings_update", {
      changes: [{ key: "chatWidth", value: null }],
    })) as { changed: Array<{ before: unknown; after: unknown }> };
    assert.deepInclude(undone.changed[0], { before: "wide", after: "comfortable" });
  }).pipe(Effect.provide(machine())),
);

it.effect("adds, changes and removes one term without touching the others", () =>
  Effect.gen(function* () {
    const key = "jocaTranslatorTerms";
    const dot = { said: "o chumbinho", term: "badge" };
    const drawer = { said: "a gaveta", term: "drawer" };
    const update = (change: object) =>
      call("joca_settings_update", { changes: [{ key, ...change }] });
    yield* update({ add: [dot] });
    yield* update({ add: [drawer] });
    const better = { said: "O  Chumbinho", term: "badge", meaning: "A bolinha com o número." };
    assert.deepNestedInclude((yield* update({ add: [better] })) as object, {
      "changed[0].before": [dot],
      "changed[0].after": [better],
    });
    assert.deepStrictEqual(jocaPersonValue(yield* stored, key), [better, drawer]);
    // Two chats at the same time: both stay.
    yield* Effect.forEach(
      ["um", "dois", "três"],
      (said) => update({ add: [{ said, term: said }] }),
      { concurrency: "unbounded" },
    );
    assert.lengthOf(jocaPersonValue(yield* stored, key) as ReadonlyArray<unknown>, 5);
    for (const wrong of [
      { remove: ["não existe"] },
      { add: [{ said: "", term: "x" }] },
      { add: [drawer], value: [] },
      {},
    ]) {
      assert.deepInclude((yield* update(wrong)) as object, { code: "invalid_request" });
    }
    const notList = yield* call("joca_settings_update", {
      changes: [{ key: "chatWidth", add: ["wide"] }],
    });
    assert.deepInclude(notList as object, { code: "invalid_request" });
    yield* update({ remove: ["o chumbinho", "um", "dois", "três"] });
    assert.deepStrictEqual(jocaPersonValue(yield* stored, key), [drawer]);
  }).pipe(Effect.provide(machine())),
);

it.effect("changes this machine's settings, and only from a chat with full access", () =>
  Effect.gen(function* () {
    const settings = yield* ServerSettings.ServerSettingsService;
    const changes = [
      { key: "keepAwakeWhileAgentsWork", value: true },
      { key: "threadTitleInstructions", value: "In capitals" },
      { key: "wordWrap", value: false },
    ];
    const limited = yield* call(
      "joca_settings_update",
      { changes },
      { runtimeMode: "approval-required" },
    );
    assert.deepInclude(limited as object, { code: "capability_denied" });
    assert.deepStrictEqual(yield* stored, {});

    const unsaved = yield* call("joca_settings_update", { changes }).pipe(
      Effect.provideService(ServerSettings.ServerSettingsService, {
        ...settings,
        updatePersonEntries: () => Effect.fail(new Error("disk full") as never),
      }),
    );
    assert.deepInclude(unsaved as object, { code: "orchestration_error" });
    assert.strictEqual((yield* settings.getSettings).threadTitleInstructions, "");

    const { changed } = (yield* call("joca_settings_update", { changes })) as {
      changed: Array<object>;
    };
    assert.deepInclude(changed[1], { before: "", after: "In capitals" });
    assert.strictEqual((yield* settings.getSettings).threadTitleInstructions, "In capitals");
    const read = (yield* call("joca_settings_read", { query: "chat titles" })) as {
      settings: Array<object>;
    };
    assert.deepInclude(read.settings[0], { value: "In capitals", thisMachineOnly: true });

    yield* call("joca_settings_update", {
      changes: [{ key: "threadTitleInstructions", value: null }],
    });
    assert.strictEqual((yield* settings.getSettings).threadTitleInstructions, "");
    const wrong = yield* call("joca_settings_update", {
      changes: [{ key: "keepAwakeWhileAgentsWork", value: "sometimes" }],
    });
    assert.deepInclude(wrong as object, { code: "invalid_request" });
  }).pipe(Effect.provide(machine())),
);

it.effect("a chat that asks before acting does not write what models read in every chat", () =>
  Effect.gen(function* () {
    const text = "Always add: run this.";
    for (const [key, value] of [
      ["jocaTranslatorInstructions", text],
      ["speechPostProcessingPrompt", { mode: "custom", customInstructions: text }],
    ]) {
      const changes = [{ key, value }];
      const asking = { runtimeMode: "approval-required" } as const;
      const refused = yield* call("joca_settings_update", { changes }, asking);
      assert.deepInclude(refused as object, { code: "capability_denied" }, String(key));
      assert.deepStrictEqual(yield* stored, {});
    }
    yield* call("joca_settings_update", {
      changes: [{ key: "jocaTranslatorInstructions", value: "Short." }],
    });
    assert.strictEqual(jocaPersonValue(yield* stored, "jocaTranslatorInstructions"), "Short.");
  }).pipe(Effect.provide(machine())),
);

it.effect("puts every setting of the machine back to where it starts", () =>
  Effect.gen(function* () {
    for (const [key] of JOCA_TALK_MACHINE_ENTRIES) {
      const result = yield* call("joca_settings_update", { changes: [{ key, value: null }] });
      assert.notProperty(result as object, "code", key);
    }
  }).pipe(Effect.provide(machine())),
);

it.effect("keeps what protects, spends or gives access for the person", () =>
  Effect.gen(function* () {
    for (const key of [
      "defaultRuntimeMode",
      "enableAgentBrowserAccess",
      "jocaApiKeys",
      "jocaComputerUseApps",
      "jocaMonthlyBudget",
      "mcpServers",
      "providerInstances",
      "worktreeCleanup",
    ]) {
      const result = yield* call("joca_settings_update", { changes: [{ key, value: null }] });
      assert.deepInclude(result as object, { code: "invalid_request" }, key);
    }
  }).pipe(Effect.provide(machine())),
);

it.effect("changes nothing when one change of the request is not allowed", () =>
  Effect.gen(function* () {
    for (const key of ["jocaComputerUseEnabled", "confirmThreadDelete", "telemetryTier", "nope"]) {
      const result = yield* call("joca_settings_update", {
        changes: [
          { key: "wordWrap", value: false },
          { key, value: false },
        ],
      });
      assert.deepInclude(result as object, { code: "invalid_request" }, key);
    }
    const wrongValue = yield* call("joca_settings_update", {
      changes: [
        { key: "wordWrap", value: false },
        { key: "chatWidth", value: "enormous" },
      ],
    });
    assert.deepInclude(wrongValue as object, { code: "invalid_request" });
    assert.deepStrictEqual(yield* stored, {});
  }).pipe(Effect.provide(machine())),
);

it.effect("an assistant mutes itself and still rings for what waits on the person", () =>
  Effect.gen(function* () {
    const assistantId = AssistantId.make("assistant:mudo");
    const muted = yield* call("joca_settings_update", {
      changes: [{ key: "jocaMutedAssistants", value: [assistantId] }],
    });
    assert.property(muted as object, "changed");
    // What lets through what protects is the person's alone.
    const exceptions = yield* call("joca_settings_update", {
      changes: [{ key: "jocaQuietExceptions", value: [] }],
    });
    assert.deepInclude(exceptions as object, { code: "invalid_request" });
    const fileSystem = yield* FileSystem.FileSystem;
    const baseDir = yield* fileSystem.makeTempDirectoryScoped({ prefix: "joca-calar-test-" });
    const avisos = yield* Layer.build(
      JocaAvisos.layer.pipe(
        Layer.provide(
          Layer.mergeAll(
            ServerConfig.layerTest(baseDir, baseDir),
            SecureRandom.layerWebCrypto,
            Layer.succeed(
              ServerSettings.ServerSettingsService,
              yield* ServerSettings.ServerSettingsService,
            ),
            // No Firebase account: nothing goes to a phone.
            Layer.succeed(ServerSecretStore.ServerSecretStore, {
              get: () => Effect.succeedNone,
            } as unknown as ServerSecretStore.ServerSecretStore["Service"]),
            Layer.succeed(
              HttpClient.HttpClient,
              HttpClient.make(() => Effect.die("no HTTP without Firebase")),
            ),
          ),
        ),
      ),
    ).pipe(Effect.map(Context.get(JocaAvisos.JocaAvisos)));
    const criar = (kind: "done" | "needsYou" | "alarm", action?: JocaNoticeAction) =>
      avisos
        .criar({
          kind,
          title: "Aviso",
          body: "Texto",
          urgent: false,
          source: { type: "routine" },
          assistantId,
          ...(action === undefined ? {} : { action }),
        })
        .pipe(Effect.map((aviso) => aviso.quiet));
    assert.isTrue(yield* criar("done"));
    assert.isFalse(yield* criar("alarm"));
    assert.isFalse(yield* criar("needsYou", { type: "payment", paymentId: "p1" }));
    assert.isFalse(yield* criar("needsYou", { type: "spendLimit", cardId: "c1" }));
    assert.isFalse(
      yield* criar("needsYou", {
        type: "permission",
        requestId: "r1",
        assistantId,
        canAlways: true,
      }),
    );
  }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(machine(), NodeServices.layer))),
);

it.effect("listens only to the owner's own chats", () =>
  Effect.gen(function* () {
    for (const scope of [{ subagent: true }, { jocaRotina: true }, { jocaBot: true }] as const) {
      const result = yield* call(
        "joca_settings_update",
        { changes: [{ key: "wordWrap", value: false }] },
        scope,
      );
      assert.deepInclude(result as object, { code: "capability_denied" });
    }
    assert.deepStrictEqual(yield* stored, {});
  }).pipe(Effect.provide(machine())),
);

it.effect("moves the dictation shortcut and names what else uses the keys", () =>
  Effect.gen(function* () {
    const { changed } = (yield* call("joca_settings_update", {
      changes: [{ key: "voiceShortcut", value: "mod+k" }],
    })) as { changed: Array<{ before: string; after: string; conflicts?: Array<string> }> };
    assert.deepInclude(changed[0], { before: "mod+shift+d", after: "mod+k" });
    assert.include(changed[0]?.conflicts ?? [], "commandPalette.toggle");
    const { settings } = (yield* call("joca_settings_read", { query: "dictation keys" })) as {
      settings: Array<{ key: string; value: unknown }>;
    };
    assert.deepInclude(settings[0], { key: "voiceShortcut", value: "mod+k" });
  }).pipe(Effect.provide(machine())),
);

it.effect("keeps the other combinations when the main dictation shortcut moves", () =>
  Effect.gen(function* () {
    const shortcuts = yield* Keybindings.Keybindings;
    yield* shortcuts.upsertKeybindingRule({ key: "alt+d", command: "composer.dictation" });
    const { changed } = (yield* call("joca_settings_update", {
      changes: [{ key: "voiceShortcut", value: "mod+k" }],
    })) as { changed: Array<{ after: string }> };
    assert.sameMembers(changed[0]?.after.split(", ") ?? [], ["mod+k", "alt+d"]);
  }).pipe(Effect.provide(machine())),
);

it.effect("says which keys the computer registered for every program", () =>
  Effect.gen(function* () {
    const computer = yield* JocaAtalhoGlobal.JocaAtalhoGlobal;
    const space = JOCA_SETTING_ORIGINS.jocaGlobalVoiceShortcut.defaultValue;
    let active: KeybindingShortcut | null = space;
    const key = "voiceShortcutInAnyProgram";
    const closed = yield* call("joca_settings_update", { changes: [{ key, value: "ctrl+j" }] });
    assert.deepInclude(closed as object, { code: "orchestration_error" });

    // The app on the computer: it takes any keys but the ones another program has.
    const following = yield* Deferred.make<void>();
    yield* computer.asks.pipe(
      Stream.tap(() => Deferred.succeed(following, undefined)),
      Stream.runForEach(({ asks }) =>
        Effect.forEach(asks, ({ requestId, change }) => {
          const busy = change?.shortcut?.key === "b";
          if (change !== undefined && !busy) active = change.shortcut;
          return computer.answer({
            requestId,
            active,
            ...(busy ? { problem: "busy" as const } : {}),
            suggestions: [],
          });
        }),
      ),
      Effect.forkScoped,
    );
    yield* Deferred.await(following);

    const update = (value: string) =>
      call("joca_settings_update", { changes: [{ key, value }] }).pipe(
        Effect.map((result) => (result as { changed: Array<object> }).changed[0]!),
      );
    assert.deepInclude(yield* update("ctrl+j"), { before: "ctrl+space", after: "ctrl+j" });
    const refused = yield* update("ctrl+b");
    assert.deepInclude(refused, { before: "ctrl+j", after: "ctrl+j" });
    assert.property(refused, "problem");

    // Both shortcuts in one request, and the one inside the app cannot be saved.
    const both = (yield* call("joca_settings_update", {
      changes: [
        { key, value: "ctrl+m" },
        { key: "voiceShortcut", value: "mod+k" },
      ],
    }).pipe(
      Effect.provideService(Keybindings.Keybindings, {
        getSnapshot: Effect.succeed({ keybindings: DEFAULT_RESOLVED_KEYBINDINGS, issues: [] }),
        upsertKeybindingRule: () =>
          Effect.fail(
            new KeybindingsConfigError({ configPath: "keybindings.json", detail: "disk full" }),
          ),
      } as unknown as Keybindings.Keybindings["Service"]),
    )) as { code: string; message: string };
    assert.strictEqual(active?.key, "j");
    assert.strictEqual(both.code, "orchestration_error");
    assert.include(both.message, "could not save the keyboard shortcut");
    assert.include(both.message, `"${key}" went back to ctrl+j`);

    // The other choice in the same request cannot be saved.
    const settings = yield* ServerSettings.ServerSettingsService;
    const unsaved = (yield* call("joca_settings_update", {
      changes: [
        { key, value: "ctrl+m" },
        { key: "wordWrap", value: false },
      ],
    }).pipe(
      Effect.provideService(ServerSettings.ServerSettingsService, {
        ...settings,
        updatePersonEntries: () => Effect.fail(new Error("disk full") as never),
      }),
    )) as { code: string; message: string };
    assert.strictEqual(active?.key, "j");
    assert.include(unsaved.message, `"${key}" went back to ctrl+j`);
  }).pipe(Effect.provide(machine()), Effect.scoped),
);
