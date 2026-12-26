import { expect, it } from "vite-plus/test";

import { DEFAULT_LOCALE } from "../../i18n/locales";
import { preferredSpeechLanguage } from "./preferredSpeechLanguage";

it("follows a translated app, and the device only when the app is in English", () => {
  expect(preferredSpeechLanguage("pt-PT", "de-DE")).toBe("pt");
  expect(preferredSpeechLanguage(DEFAULT_LOCALE, "de-DE")).toBe("de");
});
