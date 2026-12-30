import { expect, it } from "vite-plus/test";

import { termOfDraft, withoutTerm, withTerm } from "./termos.ts";

const dot = { said: "o chumbinho", term: "badge" };
const drawer = { said: "a gaveta", term: "drawer" };

it("makes a term only out of what can be kept", () => {
  expect(termOfDraft({ said: " o   chumbinho ", term: "badge", meaning: " " })).toEqual(dot);
  expect(termOfDraft({ said: "o chumbinho", term: " ", meaning: "x" })).toBeNull();
  expect(termOfDraft({ said: "x".repeat(101), term: "badge", meaning: "" })).toBeNull();
});

it("keeps one term for each way of saying it", () => {
  const terms = [dot, drawer];
  const menu = { said: "o menu", term: "sidebar" };
  expect(withTerm(terms, menu)).toEqual([menu, dot, drawer]);
  const again = { said: "A Gaveta", term: "sheet" };
  expect(withTerm(terms, again)).toEqual([dot, again]);
  expect(withTerm(terms, menu, "a gaveta")).toEqual([dot, menu]);
  // Renamed to what another one is called: the edited one stays, once.
  expect(withTerm(terms, again, "o chumbinho")).toEqual([again]);
  expect(withoutTerm(terms, "O chumbinho")).toEqual([drawer]);
});
