// JOCA: USO
import { describe, expect, it } from "vite-plus/test";

import type { RightPanelSurface } from "../../rightPanelStore";
import { paineisNovos, parteDaRota } from "./index";

describe("parteDaRota", () => {
  it("keeps the route template, never the values", () => {
    expect(parteDaRota("/_chat/$environmentId/$threadId")).toBe(
      "rota:/_chat/$environmentId/$threadId",
    );
    expect(parteDaRota("/_chat/settings/general")).toBe("rota:/_chat/settings/general");
    expect(parteDaRota("/_chat/")).toBe("rota:/_chat");
    expect(parteDaRota("__root__")).toBeNull();
    expect(parteDaRota(undefined)).toBeNull();
  });
});

describe("paineisNovos", () => {
  const terminal: RightPanelSurface = {
    id: "terminal:a",
    kind: "terminal",
    resourceId: "a",
    terminalIds: ["a"],
    activeTerminalId: "a",
  };
  const ficheiros: RightPanelSurface = { id: "files", kind: "files" };

  it("counts a panel when it appears, not while it stays open", () => {
    const antes = { chat: { surfaces: [terminal] } };
    expect(paineisNovos(antes, { chat: { surfaces: [terminal, ficheiros] } })).toEqual([
      "painel:files",
    ]);
    expect(paineisNovos(antes, antes)).toEqual([]);
    expect(paineisNovos({}, { outro: { surfaces: [terminal] } })).toEqual(["painel:terminal"]);
  });
});
