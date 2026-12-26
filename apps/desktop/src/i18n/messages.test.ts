import { msg } from "gt-i18n";
import { setLocale } from "gt-i18n";
import { afterEach, expect, it } from "vite-plus/test";

import { m } from "./messages.ts";

afterEach(() => setLocale("en"));

it("says «chat» in the app's phrases and leaves the names in them alone", async () => {
  const title = "Java Thread Pools in T3 Code";
  for (const locale of ["en", "pt-PT"]) {
    await setLocale(locale);
    expect(m(msg`Preview · ${{ title }}`), locale).toContain(title);
    expect(m(msg("This T3 home is unavailable")), locale).not.toMatch(/\bT3\b|[Tt]hread/);
  }
});
