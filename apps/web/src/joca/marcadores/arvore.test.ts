import { describe, expect, it } from "vite-plus/test";

import {
  canOpenInPreview,
  defaultTitle,
  findByUrl,
  listFolders,
  type Marcadores,
  parentIdOf,
  readMarcadores,
} from "./arvore";

const tree: Marcadores = {
  version: 1,
  bar: [
    { type: "url", id: "a", title: "A", url: "https://a.test/" },
    {
      type: "folder",
      id: "f",
      title: "F",
      children: [
        { type: "folder", id: "g", title: "G", children: [] },
        { type: "url", id: "b", title: "B", url: "https://b.test/" },
      ],
    },
  ],
  other: [{ type: "url", id: "c", title: "C", url: "https://c.test/" }],
};

describe("marcadores na web", () => {
  it("finds a bookmark by url and the folder it is in", () => {
    expect(findByUrl(tree, "https://b.test/")?.id).toBe("b");
    expect(findByUrl(tree, "https://nope.test/")).toBeUndefined();
    expect(findByUrl(tree, "")).toBeUndefined();
    expect(parentIdOf(tree, "b")).toBe("f");
    expect(parentIdOf(tree, "c")).toBe("other");
  });

  it("lists destination folders without the folder being moved", () => {
    expect(listFolders(tree).map((folder) => [folder.id, folder.depth])).toEqual([
      ["bar", 0],
      ["f", 1],
      ["g", 2],
      ["other", 0],
    ]);
    expect(listFolders(tree, "f").map((folder) => folder.id)).toEqual(["bar", "other"]);
  });

  it("opens only web addresses and rejects an unexpected bridge reply", () => {
    expect(canOpenInPreview("https://a.test/")).toBe(true);
    expect(canOpenInPreview("javascript:alert(1)")).toBe(false);
    expect(canOpenInPreview("chrome://settings")).toBe(false);
    expect(readMarcadores({ version: 1, bar: [], other: [] })).not.toBeNull();
    expect(readMarcadores({ bar: [] })).toBeNull();
    expect(defaultTitle("  ", "https://a.test/x")).toBe("a.test");
  });
});
