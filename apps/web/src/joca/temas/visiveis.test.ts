import { describe, expect, it } from "vite-plus/test";

import { isJocaThemeShown, jocaThemeFirst } from "./visiveis";

describe("isJocaThemeShown", () => {
  it.each([
    ["the T3 standard theme", null, [], true],
    ["a listed T3 theme", "grove", [], true],
    ["a hidden T3 theme nobody chose", "ember", ["joca", "joca"], false],
    ["a hidden T3 theme chosen for dark", "ember", ["joca", "ember"], true],
    ["a theme the user made", "musgo", [], true],
  ] as const)("%s", (_label, id, chosen, shown) => {
    expect(isJocaThemeShown(id, chosen)).toBe(shown);
  });
});

it("puts the Joca theme first and keeps the others in order", () => {
  expect(jocaThemeFirst([{ id: null }, { id: "grove" }, { id: "joca" }]).map((t) => t.id)).toEqual([
    "joca",
    null,
    "grove",
  ]);
});
