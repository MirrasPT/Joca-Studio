import type { PreviewSessionSnapshot } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  browserTabOnDevice,
  loopbackUrlForDevice,
  // JOCA: M-PREVIEW
  streamedTabForPage,
} from "./browserTabs";

describe("loopbackUrlForDevice", () => {
  it("opens only the environment's loopback pages on this device", () => {
    expect(loopbackUrlForDevice("http://localhost:5173/app?x=1")).toBe(
      "http://localhost:5173/app?x=1",
    );
    expect(loopbackUrlForDevice("http://127.0.0.1:3000/")).toBe("http://127.0.0.1:3000/");
    expect(loopbackUrlForDevice("http://[::1]:3000/")).toBe("http://[::1]:3000/");
    // The unspecified address would name the phone's own interfaces.
    expect(loopbackUrlForDevice("http://0.0.0.0:3000/")).toBe("http://localhost:3000/");
    expect(loopbackUrlForDevice("http://[::]:3000/")).toBe("http://localhost:3000/");
    expect(loopbackUrlForDevice("https://example.com/")).toBeNull();
    expect(loopbackUrlForDevice("http://192.168.1.5:3000/")).toBeNull();
    expect(loopbackUrlForDevice("file:///tmp/a.html")).toBeNull();
    expect(loopbackUrlForDevice("")).toBeNull();
  });
});
// JOCA: M-PREVIEW
const tab = (tabId: string, url: string | null): PreviewSessionSnapshot => ({
  threadId: "thread",
  tabId,
  navStatus: url === null ? { _tag: "Idle" } : { _tag: "Success", url, title: "" },
  canGoBack: false,
  canGoForward: false,
  runtime: "server",
  updatedAt: "2026-11-23T00:00:00.000Z",
});

describe("browserTabOnDevice", () => {
  const app = tab("app", "http://0.0.0.0:5173/");
  const docs = tab("docs", "https://example.com/");

  it("opens a loopback tab on this device unless the tunnel is off", () => {
    expect(browserTabOnDevice([app, docs], "app", false)).toEqual({
      tabId: "app",
      url: "http://localhost:5173/",
    });
    expect(browserTabOnDevice([app], undefined, false)).toEqual({
      tabId: "app",
      url: "http://localhost:5173/",
    });
    expect(browserTabOnDevice([app], "app", true)).toBeNull();
  });

  it("opens a public page on this device, with or without the tunnel", () => {
    const onDevice = { tabId: "docs", url: "https://example.com/" };
    expect(browserTabOnDevice([app, docs], "docs", false)).toEqual(onDevice);
    expect(browserTabOnDevice([app, docs], "docs", true)).toEqual(onDevice);
  });

  it("opens the latest tab when several are open and none is named", () => {
    const newer = { ...docs, updatedAt: "2026-11-24T00:00:00.000Z" };
    expect(browserTabOnDevice([app, newer], undefined, false)).toEqual({
      tabId: "docs",
      url: "https://example.com/",
    });
    expect(
      browserTabOnDevice([{ ...app, updatedAt: newer.updatedAt }, docs], undefined, false),
    ).toEqual({
      tabId: "app",
      url: "http://localhost:5173/",
    });
  });

  it("keeps the streamed view for an empty tab, a missing tab, and no tabs", () => {
    expect(browserTabOnDevice([tab("new", null)], "new", false)).toBeNull();
    expect(browserTabOnDevice([app], "gone", false)).toBeNull();
    expect(browserTabOnDevice([], undefined, false)).toBeNull();
    expect(browserTabOnDevice([tab("file", "file:///tmp/a.html")], "file", false)).toBeNull();
  });
});

describe("streamedTabForPage", () => {
  const app = tab("app", "http://0.0.0.0:5173/");
  const other = tab("other", "http://localhost:3000/");

  it("prefers the tab the page came from, then one at the same address", () => {
    expect(streamedTabForPage([app, other], { url: "http://localhost:3000/", tabId: "app" })).toBe(
      app,
    );
    expect(streamedTabForPage([app, other], { url: "http://localhost:5173/" })).toBe(app);
    expect(streamedTabForPage([app], { url: "http://localhost:5173/", tabId: "gone" })).toBe(app);
    expect(streamedTabForPage([app], { url: "http://localhost:4000/" })).toBeNull();
  });
});
