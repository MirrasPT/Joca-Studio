import { describe, expect, it } from "vite-plus/test";

import { resolveWebLocaleSelection } from "./locales";

describe("resolveWebLocaleSelection", () => {
  it.each([
    ["system", ["zh-TW", "en-GB"], "en", undefined],
    ["pt-PT", ["en-US"], "pt-PT", "pt-PT"],
  ] as const)("%s with browser languages %j", (language, browserLocales, catalog, formatting) => {
    expect(resolveWebLocaleSelection(language, browserLocales)).toEqual({
      catalogLocale: catalog,
      formattingLocale: formatting,
    });
  });

  it("system follows the desktop OS languages over the pinned browser list", () => {
    const pinned = ["en-US", "pt-PT", "pt"];
    expect(resolveWebLocaleSelection("system", pinned, ["pt-PT", "pt"])).toEqual({
      catalogLocale: "pt-PT",
      formattingLocale: undefined,
    });
    expect(resolveWebLocaleSelection("system", pinned, [])).toEqual({
      catalogLocale: "en",
      formattingLocale: undefined,
    });
    expect(resolveWebLocaleSelection("pt-PT", pinned, ["en-GB"])).toEqual({
      catalogLocale: "pt-PT",
      formattingLocale: "pt-PT",
    });
  });
});
