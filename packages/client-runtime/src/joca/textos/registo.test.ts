import { expect, it } from "vite-plus/test";

// Two areas that translate the same text differently throw on this import, and the whole app stays in English.
import { JOCA_AREA_TEXTS } from "./registo.ts";

it("the areas agree on every text they share", () => {
  expect(JOCA_AREA_TEXTS.exatas["New alarm"]).toBe("Novo alarme");
});
