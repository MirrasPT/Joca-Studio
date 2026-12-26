import { describe, expect, it } from "vite-plus/test";

import { sanitizeThreadTitle } from "./textGenerationUtils.ts";

describe("sanitizeThreadTitle", () => {
  it.each([{ raw: '"Fix login redirect"', expected: "Fix login redirect" }])(
    "unwraps only a quote pair around the whole title: $raw",
    ({ raw, expected }) => {
      expect(sanitizeThreadTitle(raw)).toBe(expected);
    },
  );

  it("does not split a flag at the truncation point", () => {
    const prefix = "a".repeat(115);
    expect(sanitizeThreadTitle(`${prefix}🇺🇸 and more words`)).toBe(`${prefix}...`);
  });
});

// JOCA: BARRA-CHATS
describe("sanitizeThreadTitle with a word limit", () => {
  it("keeps the first words and drops trailing punctuation", () => {
    expect(sanitizeThreadTitle("Fix the login page redirect", 3)).toBe("Fix the login");
    expect(sanitizeThreadTitle("Fix login redirect.", 3)).toBe("Fix login redirect");
    expect(sanitizeThreadTitle("Login redirect — mobile app", 2)).toBe("Login redirect");
    expect(sanitizeThreadTitle("Why: login, redirect…", 3)).toBe("Why: login, redirect");
    expect(sanitizeThreadTitle("   ", 3)).toBe("New thread");
  });

  it("unwraps a JSON title before cutting it", () => {
    expect(sanitizeThreadTitle('{"title": "Refresh ev-stg APP ASG instances"}', 3)).toBe(
      "Refresh ev-stg APP",
    );
  });

  it("leaves titles alone without a limit", () => {
    expect(sanitizeThreadTitle("Fix the login page redirect.")).toBe(
      "Fix the login page redirect.",
    );
  });
});
