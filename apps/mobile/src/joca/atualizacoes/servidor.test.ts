import { describe, expect, it, vi } from "vite-plus/test";

import { findEnvironmentUpdate } from "../../features/settings/environment-maintenance";

describe("verificação de atualizações do computador (M-ATUAL)", () => {
  it("não consulta as releases do T3", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    try {
      await expect(findEnvironmentUpdate("0.0.40", new AbortController().signal)).rejects.toThrow(
        "Joca Studio desktop app",
      );
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
