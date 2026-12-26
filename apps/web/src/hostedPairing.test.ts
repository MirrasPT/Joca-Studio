import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { appLinkOrigin, hasHostedPairingRequest, readHostedPairingRequest } from "./hostedPairing";

describe("hostedPairing", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("reads hosted pairing host and query token parameters", () => {
    const url = new URL("https://app.t3.codes/pair?host=100.64.1.2:3773&token=ABCD1234");

    expect(readHostedPairingRequest(url)).toEqual({
      host: "100.64.1.2:3773",
      token: "ABCD1234",
      label: "",
    });
    expect(hasHostedPairingRequest(url)).toBe(true);
  });

  it("writes links with the page's own address, and none from the packaged desktop window", () => {
    vi.stubGlobal("window", { location: new URL("https://studio.example.com/settings") });
    expect(appLinkOrigin()).toBe("https://studio.example.com");
    vi.stubGlobal("window", { location: new URL("t3code://app/settings") });
    expect(appLinkOrigin()).toBeUndefined();
  });
});
