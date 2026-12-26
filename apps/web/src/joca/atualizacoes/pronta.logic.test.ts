import type { DesktopUpdateState } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { versaoProntaAMostrar } from "./pronta.logic";

const base: DesktopUpdateState = {
  enabled: true,
  status: "idle",
  channel: "latest",
  currentVersion: "1.0.8",
  hostArch: "x64",
  appArch: "x64",
  runningUnderArm64Translation: false,
  availableVersion: null,
  downloadedVersion: null,
  releaseNotes: [],
  omittedReleaseCount: 0,
  downloadPercent: null,
  checkedAt: null,
  message: null,
  errorContext: null,
  canRetry: false,
};
const descarregada: DesktopUpdateState = {
  ...base,
  status: "downloaded",
  availableVersion: "1.0.9",
  downloadedVersion: "1.0.9",
};

describe("versaoProntaAMostrar", () => {
  it("oferece a versão descarregada que ainda não se mostrou", () => {
    expect(versaoProntaAMostrar(descarregada, new Set(), "/")).toBe("1.0.9");
    expect(versaoProntaAMostrar(descarregada, new Set(["1.0.8"]), "/settings")).toBe("1.0.9");
  });

  it("não repete uma versão já mostrada", () => {
    expect(versaoProntaAMostrar(descarregada, new Set(["1.0.9"]), "/")).toBeNull();
  });

  it("não oferece nada noutros estados", () => {
    for (const status of ["available", "downloading", "error", "idle"] as const) {
      expect(versaoProntaAMostrar({ ...descarregada, status }, new Set(), "/")).toBeNull();
    }
  });

  it("não aparece na janela flutuante do JOCA", () => {
    expect(versaoProntaAMostrar(descarregada, new Set(), "/joca")).toBeNull();
  });

  it("sem estado não oferece nada", () => {
    expect(versaoProntaAMostrar(null, new Set(), "/")).toBeNull();
  });
});
