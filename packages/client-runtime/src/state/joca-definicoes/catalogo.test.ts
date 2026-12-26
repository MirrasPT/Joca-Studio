import { JOCA_BUILT_ORIGIN_KEYS, JOCA_SETTING_ORIGINS } from "@t3tools/contracts";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { JOCA_SETTINGS_CATALOG, jocaSettingsCatalog } from "./catalogo.ts";
import type { JocaSettingsSection } from "./tipos.ts";

const text = { en: "Text", pt: "Texto" };
const section = (id: string, key: string, targetId: string): JocaSettingsSection => ({
  id,
  groupId: "general",
  order: 1,
  title: text,
  help: text,
  options: [
    {
      kind: "action",
      key,
      targetId,
      title: text,
      terms: [],
      scope: "person",
      availability: () => "available",
    },
  ],
});

describe("settings catalog", () => {
  it("refuses a key or an anchor two areas claim", () => {
    const one = [section("one", "sameKey", "one")];
    expect(() => jocaSettingsCatalog({ a: one, b: [section("two", "sameKey", "two")] })).toThrow(
      /sameKey/,
    );
    expect(() => jocaSettingsCatalog({ a: one, b: [section("two", "other", "one")] })).toThrow(
      /one/,
    );
  });

  it("ships every choice with a value its type accepts", () => {
    for (const [key, { schema, defaultValue }] of Object.entries(JOCA_SETTING_ORIGINS)) {
      expect(Schema.is(schema as Schema.Codec<unknown>)(defaultValue), key).toBe(true);
    }
  });

  it("has areas register their choices with the shipped value, and lets agents change them", () => {
    const registered = JOCA_SETTINGS_CATALOG.flatMap(({ area, options }) =>
      options.flatMap((option) =>
        option.kind === "value" && Object.hasOwn(JOCA_SETTING_ORIGINS, option.key)
          ? [{ area, option, origin: JOCA_SETTING_ORIGINS[option.key as "jocaCleanupEnabled"] }]
          : [],
      ),
    );
    for (const { area, option, origin } of registered) {
      expect(area, option.key).toBe(origin.area);
      expect(option.scope, option.key).toBe(origin.scope);
      expect(Equal.equals(option.defaultValue, origin.defaultValue), option.key).toBe(true);
    }
    expect([...JOCA_BUILT_ORIGIN_KEYS].toSorted()).toEqual(
      registered.map(({ option }) => option.key).toSorted(),
    );
  });
});
