import { expect, it } from "vite-plus/test";
import { nextJocaPersonEntry } from "@t3tools/shared/jocaPessoa";
import {
  applySpeechAliases,
  makeSpeechTextCorrector,
  wholeSpeechDictionary,
} from "./customWords.ts";

it("swaps the variants of the words that did not fit in the request", () => {
  const words = Array.from({ length: 120 }, (_, index) => ({
    term: `Word${index}`,
    aliases: [`wrong${index}`],
  }));
  const person = {
    speechCustomWords: nextJocaPersonEntry(
      "speechCustomWords",
      undefined,
      words,
      "2026-12-23T10:00:00.000Z",
    ),
  };
  const sent = words.slice(0, 100);
  expect(applySpeechAliases("wrong3 wrong119", wholeSpeechDictionary(sent, person))).toBe(
    "Word3 Word119",
  );
  // A short dictionary was sent whole, so nothing is added to it.
  expect(wholeSpeechDictionary(words.slice(0, 5), person)).toHaveLength(5);
});

it("corrects each streaming partial the same as a fresh corrector would", () => {
  const words = ["GitHub", "Kubernetes"];
  const partials = [
    "git",
    "git hub",
    "git hubs",
    "Git hub's",
    "git hub's kuber",
    "GIT HUB kubernetis",
    "git hub's kubernetis, git",
  ];
  const reused = makeSpeechTextCorrector(words);
  for (const text of partials) {
    expect(reused(text)).toBe(makeSpeechTextCorrector(words)(text));
  }
  expect(reused("git hub's kubernetis")).toBe("GitHub's Kubernetes");
});

it("prefers the longest exact match while keeping shorter fuzzy ties", () => {
  const correct = (terms: readonly string[], text: string) =>
    makeSpeechTextCorrector(
      terms,
      terms.map((term) => ({ term, aliases: [] })),
    )(text);

  expect(correct(["GitHub", "GitHub Actions"], "git hub actions")).toBe("GitHub Actions");
  expect(correct(["T3", "T3 Code"], "t 3 codex")).toBe("T3 codex");
  expect(correct(["PostgreSQL"], "postgres is fast")).toBe("PostgreSQL is fast");
});
