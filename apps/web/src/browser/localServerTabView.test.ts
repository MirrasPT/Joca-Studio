import type { PreviewNavStatus } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { localServerTabPageUrl, localServerTabUnreachable } from "./localServerTabView";

const server = (navStatus: PreviewNavStatus) => ({ runtime: "server" as const, navStatus });
const success = (url: string): PreviewNavStatus => ({ _tag: "Success", url, title: "" });

// JOCA: D-PREVIEW
describe("localServerTabPageUrl", () => {
  it("shows another environment's localhost tab on this computer", () => {
    for (const url of ["http://localhost:5173/a", "http://127.0.0.1:3000/", "http://[::1]:8080/"]) {
      expect(localServerTabPageUrl("desktop", server(success(url)), false)).toBe(url);
    }
    expect(
      localServerTabPageUrl(
        "desktop",
        server({ _tag: "Loading", url: "http://localhost:3000/", title: "" }),
        false,
      ),
    ).toBe("http://localhost:3000/");
  });

  it("keeps the stream when this computer can't load the page or the user chose it", () => {
    const page = server(success("http://localhost:3000/"));
    expect(localServerTabPageUrl(null, page, false)).toBeNull();
    expect(localServerTabPageUrl("server", page, false)).toBeNull();
    expect(localServerTabPageUrl("desktop", page, true)).toBeNull();
    expect(localServerTabPageUrl("desktop", server(success("https://example.com/")), false)).toBe(
      null,
    );
    expect(localServerTabPageUrl("desktop", server({ _tag: "Idle" }), false)).toBeNull();
    expect(
      localServerTabPageUrl(
        "desktop",
        server({
          _tag: "LoadFailed",
          url: "http://localhost:3000/",
          title: "",
          code: -102,
          description: "",
        }),
        false,
      ),
    ).toBeNull();
    expect(localServerTabPageUrl("desktop", null, false)).toBeNull();
  });
});

describe("localServerTabUnreachable", () => {
  const failed = (url: string): PreviewNavStatus => ({
    _tag: "LoadFailed",
    url,
    title: "",
    code: -102,
    description: "ERR_CONNECTION_REFUSED",
  });

  it("gives up only when the page's own server is unreachable from here", () => {
    const page = "http://localhost:3000/";
    expect(localServerTabUnreachable(page, failed("http://localhost:3000/other"))).toBe(true);
    expect(localServerTabUnreachable(page, failed("http://localhost:4000/"))).toBe(false);
    expect(localServerTabUnreachable(page, success(page))).toBe(false);
    expect(localServerTabUnreachable(page, undefined)).toBe(false);
  });
});
