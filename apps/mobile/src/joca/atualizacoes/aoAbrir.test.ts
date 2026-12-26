import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("react-native", () => ({}));
vi.mock("expo-application", () => ({}));
vi.mock("../i18n/texto", () => ({}));
vi.mock("./fluxo", () => ({}));

import { deveVerificar, INTERVALO_MS } from "./aoAbrir";

describe("deveVerificar", () => {
  const t = 1_800_000_000_000;

  it("primeira vez depois de abrir: verifica", () => {
    expect(deveVerificar(null, t)).toBe(true);
  });

  it("dentro de 6 h: não verifica", () => {
    expect(INTERVALO_MS).toBe(6 * 60 * 60 * 1000);
    expect(deveVerificar(t, t)).toBe(false);
    expect(deveVerificar(t, t + INTERVALO_MS - 1)).toBe(false);
  });

  it("passadas 6 h: verifica de novo", () => {
    expect(deveVerificar(t, t + INTERVALO_MS)).toBe(true);
    expect(deveVerificar(t, t + 2 * INTERVALO_MS)).toBe(true);
  });
});
