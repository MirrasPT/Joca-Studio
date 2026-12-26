import { describe, expect, it } from "@effect/vitest";

import { defaultDriverPath } from "./jocaCuaDriver.ts";

describe("cua driver", () => {
  it("looks for the driver where the official installer puts it", () => {
    expect(
      defaultDriverPath("win32", { LOCALAPPDATA: "C:\\Users\\a\\AppData\\Local" }, "C:\\Users\\a"),
    ).toBe("C:\\Users\\a\\AppData\\Local\\Programs\\Cua\\cua-driver\\bin\\cua-driver.exe");
    expect(defaultDriverPath("darwin", {}, "/Users/a")).toBe("/Users/a/.local/bin/cua-driver");
    expect(defaultDriverPath("linux", { JOCA_CUA_DRIVER_PATH: "/opt/cua" }, "/home/a")).toBe(
      "/opt/cua",
    );
  });
});
