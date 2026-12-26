import { describe, expect, it } from "vite-plus/test";

import { removeConnectKeys } from "./connectKeys";

describe("removeConnectKeys", () => {
  it("removes the T3 Connect session, keeps the key the direct link signs with, never throws", () => {
    const removed: string[] = [];
    const locked = (key: string) => {
      removed.push(key);
      return Promise.reject(new Error("keystore locked"));
    };

    expect(() => removeConnectKeys(locked)).not.toThrow();

    expect(removed).toEqual(["__clerk_client_jwt", "t3code.cloud.relay-access-tokens"]);
  });
});
