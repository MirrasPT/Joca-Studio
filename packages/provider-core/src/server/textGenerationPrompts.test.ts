import { describe, expect, it } from "vite-plus/test";

import { buildPrContentPrompt, buildThreadTitlePrompt } from "./textGenerationPrompts.ts";
import { normalizeCliError } from "./textGenerationUtils.ts";

describe("normalizeCliError", () => {
  it("does not expose CLI failure details in the public error message", () => {
    const result = normalizeCliError(
      "codex",
      "generateCommitMessage",
      new Error("request failed with access_token=secret-token"),
      "Failed to generate a commit message",
    );

    expect(result.detail).toBe("Failed to generate a commit message");
    expect(result.message).not.toContain("secret-token");
  });
});

describe("buildPrContentPrompt", () => {
  const change = {
    baseBranch: "main",
    headBranch: "feature/subtract",
    commitSummary: "Add subtract helper",
    diffSummary: "math.ts | 4 ++++",
    diffPatch: "+export function subtract(a: number, b: number) {",
  };
  const requiredHeadings =
    "body must be markdown and include headings '## Summary' and '## Testing'";

  it("lets custom instructions replace the default body format", () => {
    const { prompt } = buildPrContentPrompt({
      ...change,
      policy: {
        kind: "custom",
        inferRepositoryConventions: false,
        changeRequestInstructions:
          "Always leave the PR/MR description completely empty. Do not include headings, summaries, testing notes, or attribution.",
      },
    });
    expect(prompt).toContain("Always leave the PR/MR description completely empty.");
    expect(prompt).not.toContain(requiredHeadings);
  });

  // JOCA: BARRA-CHATS — small models copy the examples' length, so none may exceed the limit.
  it("asks for at most 3 words and gives no longer example titles", () => {
    for (const previousTitle of [undefined, "Hyperdrive Config Crash"]) {
      const { prompt } = buildThreadTitlePrompt({ message: "Fix login", previousTitle });
      expect(prompt).toContain("At most 3 words");
      const examples = [...prompt.matchAll(/"([^"]+?)[,.]?"/g)]
        .map((match) => match[1] ?? "")
        .filter((quoted) => /^[A-Z0-9][A-Za-z0-9-]*( [A-Za-z0-9-]+)*$/.test(quoted));
      // Sentence case, so the filter must not require a capital on every word.
      expect(examples).toContain("Thread startup failure");
      expect(examples.filter((example) => example.split(" ").length > 3)).toEqual([]);
    }
  });
});
