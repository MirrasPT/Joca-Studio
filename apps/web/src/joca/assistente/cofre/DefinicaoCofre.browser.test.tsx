import { vaultContentsChanged } from "@t3tools/client-runtime/state/joca-cofre";
import type { JocaCardSpend } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";

import { act, render } from "../../../../test/render";
import { Limites } from "../regras/DefinicaoLimites";
import { TirarCartao } from "./DefinicaoCofre";

it("says which card and waits for a yes before removing it", async () => {
  const onTirar = vi.fn();
  await using _screen = await render(
    <TirarCartao nome="Pessoal · Visa ••1111 · 05/31" disabled={false} onTirar={onTirar} />,
  );
  await page.getByRole("button", { name: "Remove card" }).click();
  const pergunta = page.getByRole("alertdialog");
  await expect.element(pergunta.getByText("Pessoal · Visa ••1111 · 05/31")).toBeVisible();
  expect(onTirar).not.toHaveBeenCalled();

  await pergunta.getByRole("button", { name: "Remove card" }).click();
  expect(onTirar).toHaveBeenCalledOnce();
});

const cartao = (label: string, currency: string): JocaCardSpend => ({
  cardId: label,
  label,
  last4: "1111",
  limits: { currency, perPaymentMinor: 1000, perMonthMinor: 2000 },
  active: true,
  spentThisMonthMinor: 0,
  pausedCount: 0,
});

it("reads the limits again when the cards change, and names a currency that does not exist", async () => {
  let cards = [cartao("Cartão três", "EUR")];
  const ler = async () => ({
    _tag: "Success" as const,
    value: { cardsAvailable: true, month: "2026-12", cards },
  });
  await using _screen = await render(<Limites ler={ler} />);
  await expect.element(page.getByText("Cartão três · •••• 1111")).toBeVisible();

  cards = [cartao("Cartão quatro", "ZZZ")];
  await act(() => vaultContentsChanged());
  await expect.element(page.getByText("Cartão quatro · •••• 1111")).toBeVisible();
  await expect
    .element(page.getByText("The currency ZZZ doesn't exist. Use a code such as EUR or USD."))
    .toBeVisible();
});
