import { describe, expect, it } from "vite-plus/test";

import {
  activeVideoMomentIndex,
  jocaBrowserPreviewUrl,
  jocaDocumentPreviewRequest,
  jocaPreviewLabel,
  sortedVideoMoments,
} from "./jocaConteudo.ts";

const assetUrl = "http://192.0.2.10:3773/api/assets/token/Contas.xlsx?v=1";

describe("jocaPreviewLabel", () => {
  const app = "http://127.0.0.1:3773/";
  const file = "#file=%2Fapi%2Fassets%2Ftoken%2FContas.xlsx&name=Contas.xlsx";

  it("names a file open in the app's own viewer page", () => {
    for (const host of ["127.0.0.1", "localhost"]) {
      const viewer = `http://${host}:3773/epub-preview.html`;
      expect(jocaPreviewLabel(viewer + file, "", app)).toBe("Contas.xlsx");
      expect(jocaPreviewLabel(viewer, "Contas.xlsx", app)).toBe("Contas.xlsx");
    }
  });

  it("never lets another site choose what the address bar says", () => {
    const lie = "https://accounts.google.com/signin";
    const named = `#file=/api/assets/x&name=${encodeURIComponent(lie)}`;
    for (const site of [
      "https://mau.example/epub-preview.html",
      "http://localhost:5173/epub-preview.html",
      "http://127.0.0.1.mau.example:3773/epub-preview.html",
      "https://127.0.0.1:3773/epub-preview.html",
    ]) {
      expect(jocaPreviewLabel(site, lie, app)).toBe(site);
      expect(jocaPreviewLabel(site + named, lie, app)).toBe(site + named);
      expect(jocaPreviewLabel(site, lie, null)).toBe(site);
    }
  });
});

describe("jocaBrowserPreviewUrl", () => {
  it("sends documents and archives through the viewer page, which reads the same file back", () => {
    for (const [kind, name, mimeType] of [
      ["office", "Contas & mais.xlsx", ""],
      ["archive", "Tudo #1.zip", "application/zip"],
    ] as const) {
      const viewer = new URL(jocaBrowserPreviewUrl({ assetUrl, kind, name, mimeType })!);
      expect(viewer.pathname).toBe("/epub-preview.html");
      expect(jocaDocumentPreviewRequest(viewer)).toEqual({ src: assetUrl, name, mimeType });
    }
  });

  it("opens the rest as it is, at the asked moment, and only signed files", () => {
    const file = { name: "a", mimeType: "" };
    expect(jocaBrowserPreviewUrl({ ...file, assetUrl, kind: "pdf" })).toBe(assetUrl);
    expect(jocaBrowserPreviewUrl({ ...file, assetUrl, kind: "video", atMs: 1500 })).toBe(
      `${assetUrl}#t=1.5`,
    );
    for (const refused of ["file:///C:/a.pdf", "http://192.0.2.10/admin", "javascript:alert(1)"]) {
      expect(jocaBrowserPreviewUrl({ ...file, assetUrl: refused, kind: "pdf" })).toBeNull();
    }
  });
});

it("follows the sentence being said, whatever order they came in", () => {
  const moments = sortedVideoMoments([
    { atMs: 5000, text: "b" },
    { atMs: 1000, text: "a" },
    { atMs: 2000, text: " " },
  ]);
  expect(moments.map((moment) => moment.text)).toEqual(["a", "b"]);
  expect([0, 1000, 4999, 5000].map((at) => activeVideoMomentIndex(moments, at))).toEqual([
    -1, 0, 0, 1,
  ]);
});
