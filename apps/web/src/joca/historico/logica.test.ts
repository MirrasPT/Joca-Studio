import { describe, expect, it } from "vite-plus/test";

import type { Marcadores } from "../marcadores/arvore";
import {
  agruparPorDia,
  bookmarkMatches,
  type HistoricoEntrada,
  juntarSugestoes,
  moverSelecao,
  readEntradas,
} from "./logica";

const tree: Marcadores = {
  version: 1,
  bar: [
    { type: "url", id: "a", title: "Docs do projeto", url: "https://example.com/github-docs" },
    {
      type: "folder",
      id: "f",
      title: "Trabalho",
      children: [{ type: "url", id: "b", title: "GitHub", url: "https://github.com/" }],
    },
    { type: "url", id: "c", title: "Script", url: "javascript:alert(1)" },
  ],
  other: [{ type: "url", id: "d", title: "GitHub outra vez", url: "https://github.com/" }],
};

const entry = (url: string, title: string, lastVisitAt = 0): HistoricoEntrada => ({
  url,
  title,
  lastVisitAt,
  visitCount: 1,
});

describe("bookmarkMatches", () => {
  it("puts prefix matches first, skips folders, duplicates and non-web addresses", () => {
    expect(bookmarkMatches(tree, " Git ").map((item) => item.url)).toEqual([
      "https://github.com/",
      "https://example.com/github-docs",
    ]);
    expect(bookmarkMatches(tree, "script")).toEqual([]);
    expect(bookmarkMatches(tree, "   ")).toEqual([]);
  });
});

describe("juntarSugestoes", () => {
  it("lists bookmarks first, drops history duplicates and stale rows, and caps the total", () => {
    const bookmarks = bookmarkMatches(tree, "git");
    const history = [
      entry("https://github.com/", "GitHub"),
      entry("https://gitlab.com/", "GitLab"),
      entry("https://news.test/", "Old query"),
      entry("https://git-scm.com/", "Git"),
    ];
    expect(juntarSugestoes(bookmarks, history, "git", 3)).toEqual([
      { kind: "bookmark", url: "https://github.com/", title: "GitHub" },
      { kind: "bookmark", url: "https://example.com/github-docs", title: "Docs do projeto" },
      { kind: "history", url: "https://gitlab.com/", title: "GitLab" },
    ]);
    expect(juntarSugestoes(bookmarks, history, "")).toEqual([]);
  });
});

describe("moverSelecao", () => {
  it("cycles through the typed text (-1) and the rows", () => {
    expect(moverSelecao(-1, 1, 3)).toBe(0);
    expect(moverSelecao(2, 1, 3)).toBe(-1);
    expect(moverSelecao(-1, -1, 3)).toBe(2);
    expect(moverSelecao(0, -1, 3)).toBe(-1);
    expect(moverSelecao(-1, 1, 0)).toBe(-1);
  });
});

describe("agruparPorDia", () => {
  it("groups by local day, newest first", () => {
    const now = new Date(2026, 10, 17, 9).getTime();
    const groups = agruparPorDia(
      [
        entry("https://a.test/", "A", new Date(2026, 10, 16, 23).getTime()),
        entry("https://b.test/", "B", new Date(2026, 10, 17, 8).getTime()),
        entry("https://c.test/", "C", new Date(2026, 10, 17, 0, 5).getTime()),
        entry("https://d.test/", "D", new Date(2026, 9, 20, 12).getTime()),
      ],
      now,
    );
    expect(groups.map((group) => [group.daysAgo, group.entries.map((e) => e.title)])).toEqual([
      [0, ["B", "C"]],
      [1, ["A"]],
      [28, ["D"]],
    ]);
  });
});

describe("readEntradas", () => {
  it("rejects an unexpected shape instead of treating it as empty", () => {
    expect(readEntradas([entry("https://a.test/", "A")])).toHaveLength(1);
    expect(readEntradas([{ url: "https://a.test/" }])).toBeNull();
    expect(readEntradas({})).toBeNull();
  });
});
