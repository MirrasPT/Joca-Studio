import { describe, expect, it } from "vite-plus/test";

import {
  addMarcador,
  editMarcador,
  EMPTY_MARCADORES,
  findMarcador,
  mergeImportados,
  moveMarcador,
  removeMarcador,
  type Marcadores,
  type MarcadorOp,
} from "./arvore.ts";

const link = (id: string) => ({ type: "url" as const, id, title: id, url: `https://${id}.test/` });
const folder = (id: string, children: Marcadores["bar"] = []) => ({
  type: "folder" as const,
  id,
  title: id,
  children,
});

const tree: Marcadores = {
  version: 1,
  bar: [link("a"), folder("f", [link("b"), folder("g", [link("c")])]), link("d")],
  other: [link("e")],
};

const ok = (op: MarcadorOp) => {
  if (!op.ok) throw new Error(op.reason);
  return op.tree;
};
const ids = (nodes: Marcadores["bar"]) => nodes.map((node) => node.id);

describe("marcadores: operações na árvore", () => {
  it("adds at an index, at the end, and inside a folder", () => {
    expect(ids(ok(addMarcador(tree, "bar", link("x"), 1)).bar)).toEqual(["a", "x", "f", "d"]);
    expect(ids(ok(addMarcador(tree, "other", link("x"))).other)).toEqual(["e", "x"]);
    const inside = ok(addMarcador(tree, "g", link("x")));
    expect(findMarcador(inside, "g")).toMatchObject({ children: [{ id: "c" }, { id: "x" }] });
    expect(addMarcador(tree, "a", link("x"))).toEqual({ ok: false, reason: "not-a-folder" });
    expect(addMarcador(tree, "nope", link("x"))).toEqual({ ok: false, reason: "not-found" });
  });

  it("edits title and url, but never a folder url or a root", () => {
    expect(findMarcador(ok(editMarcador(tree, "c", { url: "https://new.test/" })), "c")).toEqual({
      ...link("c"),
      url: "https://new.test/",
    });
    expect(findMarcador(ok(editMarcador(tree, "g", { title: "G" })), "g")?.title).toBe("G");
    expect(editMarcador(tree, "g", { url: "https://x.test/" }).ok).toBe(false);
    expect(editMarcador(tree, "bar", { title: "x" })).toEqual({ ok: false, reason: "root" });
  });

  it("removes nested nodes and refuses roots", () => {
    const next = ok(removeMarcador(tree, "g"));
    expect(findMarcador(next, "g")).toBeUndefined();
    expect(findMarcador(next, "c")).toBeUndefined();
    expect(removeMarcador(tree, "other")).toEqual({ ok: false, reason: "root" });
  });

  it("moves between folders and refuses to move a folder into itself", () => {
    const moved = ok(moveMarcador(tree, "a", "g", 0));
    expect(ids(moved.bar)).toEqual(["f", "d"]);
    expect(findMarcador(moved, "g")).toMatchObject({ children: [{ id: "a" }, { id: "c" }] });
    expect(ids(ok(moveMarcador(tree, "a", "bar", 2)).bar)).toEqual(["f", "d", "a"]);
    expect(moveMarcador(tree, "f", "g")).toEqual({ ok: false, reason: "cycle" });
    expect(moveMarcador(tree, "f", "f")).toEqual({ ok: false, reason: "cycle" });
  });

  it("imports into an empty tree as-is, else into an «Imported from» folder", () => {
    let n = 0;
    const newId = () => `n${++n}`;
    const imported = { bar: [link("i")], other: [link("j")] };
    const fresh = mergeImportados(EMPTY_MARCADORES, imported, "Chrome", newId);
    expect(fresh.bar).toEqual([{ ...link("i"), id: "n1" }]);
    expect(fresh.other).toEqual([{ ...link("j"), id: "n2" }]);

    const merged = mergeImportados(tree, imported, "Helium", newId);
    expect(merged.other).toEqual(tree.other);
    expect(merged.bar.at(-1)).toMatchObject({
      type: "folder",
      title: "Imported from Helium",
      children: [{ id: "n3" }, { type: "folder", title: "Other bookmarks", id: "n5" }],
    });
  });
});
