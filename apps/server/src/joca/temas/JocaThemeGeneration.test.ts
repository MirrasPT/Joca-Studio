import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { ProviderInstanceId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as TestClock from "effect/testing/TestClock";

import * as ProviderRegistry from "../../provider/ProviderRegistry.ts";
import * as ServerSettings from "../../serverSettings.ts";
import * as TextGeneration from "../../textGeneration/TextGeneration.ts";
import * as JocaThemeGeneration from "./JocaThemeGeneration.ts";
import { finishJocaThemeReply } from "./themePrompt.ts";

const reply = (overrides: Record<string, unknown> = {}) =>
  JSON.stringify({
    name: "Musgo",
    appearance: "dark",
    canvas: "#1b231d",
    accent: "#7a9a5b",
    text: "#e8efe6",
    corners: "round",
    font: "serif",
    other: { canvas: "#f2f5ef", accent: "#4f6f35", text: "#1b231d" },
    ...overrides,
  });

describe("finishJocaThemeReply", () => {
  it.each([
    ["a valid answer", reply(), { appearance: "dark", text: "#e8efe6" }, []],
    ["an answer in a code fence", "```json\n" + reply() + "\n```", { appearance: "dark" }, []],
    [
      "an appearance that contradicts the canvas",
      reply({ appearance: "light" }),
      { appearance: "dark" },
      ["appearance"],
    ],
    ["text below AA on the canvas", reply({ text: "#3a4a3c" }), { text: null }, ["text-contrast"]],
    [
      "the opposite mode",
      reply(),
      { other: { canvas: "#f2f5ef", accent: "#4f6f35", text: "#1b231d" } },
      [],
    ],
    [
      "an opposite mode with the same brightness",
      reply({ other: { canvas: "#101510", accent: "#4f6f35", text: "#e8efe6" } }),
      { other: undefined },
      ["no-other"],
    ],
    ["no opposite mode", reply({ other: undefined }), { other: undefined }, ["no-other"]],
  ])("keeps %s, fixing what it can", (_label, raw, expected, adjustments) => {
    const result = finishJocaThemeReply(raw);
    assert.strictEqual(result._tag, "Valid");
    if (result._tag !== "Valid") return;
    for (const [key, value] of Object.entries(expected)) {
      assert.deepStrictEqual(result.draft[key as keyof typeof result.draft], value);
    }
    assert.deepStrictEqual<ReadonlyArray<string>>(result.adjustments, adjustments);
  });

  it.each([
    ["a color name", reply({ canvas: "dark green" })],
    ["an unknown corner style", reply({ corners: "pill" })],
    ["prose", "Here is a nice green theme."],
  ])("rejects %s", (_label, raw) => {
    assert.strictEqual(finishJocaThemeReply(raw)._tag, "Invalid");
  });
});

const textGenerationSelection = { instanceId: ProviderInstanceId.make("codex"), model: "cheap" };

const serviceLayer = (
  generateTranscriptionPostProcessing: TextGeneration.TextGeneration["Service"]["generateTranscriptionPostProcessing"],
  providers: ReadonlyArray<Record<string, unknown>> = [
    {
      instanceId: textGenerationSelection.instanceId,
      driver: "codex",
      enabled: true,
      installed: true,
      status: "ready",
      auth: { status: "authenticated" },
    },
  ],
) =>
  JocaThemeGeneration.layer.pipe(
    Layer.provide(
      Layer.succeed(TextGeneration.TextGeneration, {
        generateTranscriptionPostProcessing,
      } as unknown as TextGeneration.TextGeneration["Service"]),
    ),
    Layer.provide(
      Layer.succeed(ProviderRegistry.ProviderRegistry, {
        getProviders: Effect.succeed(providers),
      } as unknown as ProviderRegistry.ProviderRegistry["Service"]),
    ),
    Layer.provide(
      ServerSettings.layerTest({ textGenerationModelSelection: textGenerationSelection }),
    ),
    Layer.provide(NodeServices.layer),
  );

const generate = JocaThemeGeneration.JocaThemeGeneration.use((themes) =>
  themes.generate({ request: "escuro, verde-musgo, cantos redondos, letra séria" }),
);

describe("JocaThemeGeneration", () => {
  it.effect("asks the model again once when its first answer is not a theme", () =>
    Effect.gen(function* () {
      const calls = yield* Ref.make(0);
      const result = yield* generate.pipe(
        Effect.provide(
          serviceLayer(() =>
            Ref.getAndUpdate(calls, (count) => count + 1).pipe(
              Effect.map((count) => ({ transcription: count === 0 ? "not json" : reply() })),
            ),
          ),
        ),
      );
      assert.strictEqual(yield* Ref.get(calls), 2);
      assert.deepStrictEqual(result.adjustments, ["asked-again"]);
      assert.strictEqual(result.draft.font, "serif");
    }),
  );

  it.effect("says no model is set up instead of calling one", () =>
    Effect.gen(function* () {
      const calls = yield* Ref.make(0);
      const error = yield* generate.pipe(
        Effect.flip,
        Effect.provide(
          serviceLayer(
            () =>
              Ref.update(calls, (count) => count + 1).pipe(Effect.as({ transcription: reply() })),
            [],
          ),
        ),
      );
      assert.strictEqual(error.reason, "no-provider");
      assert.strictEqual(yield* Ref.get(calls), 0);
    }),
  );

  it.effect("gives up with a named timeout when the model never answers", () =>
    Effect.gen(function* () {
      const fiber = yield* generate.pipe(
        Effect.flip,
        Effect.provide(serviceLayer(() => Effect.never)),
        Effect.forkChild({ startImmediately: true }),
      );
      yield* TestClock.adjust(JocaThemeGeneration.JOCA_THEME_TIMEOUT);
      const error = yield* Fiber.join(fiber);
      assert.strictEqual(error.reason, "timeout");
    }),
  );
});
