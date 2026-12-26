import { setLocale } from "gt-react";
import { chooseSetupSpeechModel } from "@t3tools/shared/speech";
import { expect, it, vi } from "vite-plus/test";

import "../i18n/initializeI18n";
import { preferredSpeechLanguages } from "./preferredSpeechLanguages";

const model = (id: string, languages: string[]) => ({
  id,
  languages,
  supportsLanguageDetection: languages.length > 1,
});
const offered = async (locale: string) => {
  await setLocale(locale);
  return chooseSetupSpeechModel([model("english", ["en"]), model("many", ["en", "pt"])], {
    selectedModelId: "english",
    intent: "auto",
    preferred: preferredSpeechLanguages(),
    benchmarkTier: undefined,
  })?.model.id;
};

it("offers a model that hears the app's language, whatever the system speaks", async () => {
  using _system = vi.spyOn(navigator, "languages", "get").mockReturnValue(["en-US"]);
  await using _english = { [Symbol.asyncDispose]: () => setLocale("en") };
  expect(await offered("pt-PT")).toBe("many");
  expect(await offered("en")).toBe("english");
});
