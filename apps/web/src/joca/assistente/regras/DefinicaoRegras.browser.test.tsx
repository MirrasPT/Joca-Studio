import type { JocaSpendLimitsSnapshot } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";

import "~/index.css";

const semCartoes = {
  cards: [],
  cardsAvailable: false,
  month: "2026-11",
} as unknown as JocaSpendLimitsSnapshot;

const rpc = vi.hoisted(() => ({
  lerLimites: vi.fn(),
  definirLimites: vi.fn(),
  usePodeDefinirLimites: vi.fn(() => true),
}));
vi.mock(import("./rpc"), () => rpc as never);
vi.mock(import("../avisos/rpc"), () => ({ avisarSeFalhou: () => true }) as never);

import { render } from "../../../../test/render";
import { Limites } from "./DefinicaoLimites";
import { Regras } from "./DefinicaoRegras";

it("the rules say what asks, and offer no «Allow» that rules nothing", async () => {
  await using screen = await render(<Regras />);
  await expect.element(screen.getByText("Paying and buying always ask.")).toBeVisible();
  await expect.element(screen.getByText(/With Codex or Antigravity/)).toBeVisible();
  expect(screen.getByRole("combobox").elements()).toEqual([]);
  expect(document.body.textContent).not.toContain("JOCA");
});

it("without saved cards the limits say so", async () => {
  rpc.lerLimites.mockResolvedValue({ _tag: "Success", value: semCartoes });
  await using screen = await render(<Limites />);
  await expect.element(screen.getByText("No saved cards yet.")).toBeVisible();
});
