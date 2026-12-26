import { assert, describe, expect, it } from "@effect/vitest";
import { ProviderInstanceId, TextGenerationError } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import { decodeJsonReply, fromRunner } from "./textGenerationOperations.ts";

const cleanupPromptSentBy = (options?: { readonly enforcesOutputSchema?: boolean }) => {
  let prompt = "";
  const textGeneration = fromRunner(
    "test",
    (request) => {
      prompt = request.prompt;
      return decodeJsonReply(request, "test", '{"transcription":"Hello world."}');
    },
    options,
  );
  return textGeneration
    .generateTranscriptionPostProcessing({
      cwd: "/",
      prompt: "Clean up the transcript.",
      modelSelection: { instanceId: ProviderInstanceId.make("test"), model: "test" },
    })
    .pipe(
      Effect.map(() => prompt),
      Effect.runPromise,
    );
};

describe("generateTranscriptionPostProcessing", () => {
  it("asks prompt-only runners for the JSON reply they decode", async () => {
    expect(await cleanupPromptSentBy()).toContain(
      'Return only a JSON object with a single "transcription"',
    );
  });

  it("does not ask for JSON when the runner enforces the output schema", async () => {
    expect(await cleanupPromptSentBy({ enforcesOutputSchema: true })).toBe(
      "Clean up the transcript.",
    );
  });
});

// regression: #23726 a reply that echoes the schema key replaced the seed title with "title"
it.effect("fails a thread title reply that is only the schema key", () =>
  Effect.gen(function* () {
    const textGeneration = fromRunner("Stub", (request) =>
      decodeJsonReply(request, "Stub", '{"title":"title","needsRefinement":false}'),
    );

    const outcome = yield* textGeneration
      .generateThreadTitle({
        cwd: process.cwd(),
        message: "$implement Issue #140",
        modelSelection: {
          instanceId: ProviderInstanceId.make("pi"),
          model: "anthropic/claude-haiku-4-5",
        },
      })
      .pipe(Effect.match({ onFailure: (error) => error, onSuccess: (result) => result }));

    assert.instanceOf(outcome, TextGenerationError);
    assert.strictEqual(outcome.operation, "generateThreadTitle");
  }),
);

// JOCA: BARRA-CHATS
it.effect("cuts generated titles to 3 words unless the user has title instructions", () =>
  Effect.gen(function* () {
    const textGeneration = fromRunner("Stub", (request) =>
      decodeJsonReply(request, "Stub", '{"title":"Fix the login page redirect"}'),
    );
    const input = {
      cwd: process.cwd(),
      message: "fix the login page redirect",
      modelSelection: {
        instanceId: ProviderInstanceId.make("pi"),
        model: "anthropic/claude-haiku-4-5",
      },
    };

    assert.strictEqual((yield* textGeneration.generateThreadTitle(input)).title, "Fix the login");
    assert.strictEqual(
      (yield* textGeneration.generateThreadTitle({ ...input, instructions: " " })).title,
      "Fix the login",
    );
    assert.strictEqual(
      (yield* textGeneration.generateThreadTitle({ ...input, instructions: "Use long titles." }))
        .title,
      "Fix the login page redirect",
    );
  }),
);
