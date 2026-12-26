import { describe, expect, it } from "vite-plus/test";

import { machineUrl } from "./tunnelMachines";

// JOCA: máquinas
describe("machineUrl", () => {
  it("names the machine on loopback URLs only", () => {
    expect(machineUrl("http://localhost:3000/a?b=1", "mac")).toBe(
      "http://mac.localhost:3000/a?b=1",
    );
    expect(machineUrl("http://127.0.0.1:5173/", "pc-windows")).toBe(
      "http://pc-windows.localhost:5173/",
    );
    expect(machineUrl("http://192.168.1.20:3000/", "mac")).toBe("http://192.168.1.20:3000/");
  });

  it("leaves the URL alone while machines aren't named", () => {
    expect(machineUrl("http://localhost:3000/", null)).toBe("http://localhost:3000/");
  });
});
