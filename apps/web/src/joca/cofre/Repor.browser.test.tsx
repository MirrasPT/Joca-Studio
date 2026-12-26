import { EnvironmentId, type JocaBackupRestored } from "@t3tools/contracts";
import * as Atom from "effect/reactivity/Atom";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { DialogPopup } from "~/components/ui/dialog";
import "~/index.css";

import { render } from "../../../test/render";
import { FaixaDeReinicio } from "../copias/AvisoDeReinicio";
import { type DialogoRepor, JaTenhoUmaCopia } from "./Repor";

const reposta = { restartNeeded: true } as JocaBackupRestored;

/** The window after a restore worked, still open and asking for a restart. */
const JanelaReposta: typeof DialogoRepor = (props) => (
  <DialogPopup>
    <button type="button" onClick={() => props.onReposta(reposta)}>
      The restore works
    </button>
    <button type="button" onClick={props.onFechar}>
      Shut the window
    </button>
  </DialogPopup>
);

it("says a restore worked before its window closes, so a restart right there loses nothing", async () => {
  const onReposta = vi.fn();
  const onFechada = vi.fn();
  await using _screen = await render(
    <JaTenhoUmaCopia
      environmentId={EnvironmentId.make("casa")}
      janela={JanelaReposta}
      onReposta={onReposta}
      onFechada={onFechada}
    />,
  );
  await page.getByRole("button", { name: "I already have a backup" }).click();
  await userEvent.click(page.getByRole("button", { name: "The restore works" }));

  expect(onReposta).toHaveBeenCalledExactlyOnceWith(reposta);
  expect(onFechada).not.toHaveBeenCalled();

  await userEvent.click(page.getByRole("button", { name: "Shut the window" }));
  expect(onFechada).toHaveBeenCalledOnce();
  expect(onReposta).toHaveBeenCalledOnce();
});

it("asks for a restart on every screen, with the button only where the app can do it", async () => {
  const relaunchApp = vi.fn(() => Promise.resolve());
  const pode = Atom.make(true);
  const podeDesistir = () => pode;
  const desistir = vi.fn(async () => ({ _tag: "Failure" as const, error: "not here" }));
  const pasta = "/dados/joca-copias/antes-da-reposicao";
  const maquina = { environmentId: EnvironmentId.make("casa"), maquina: "Casa", pasta };
  {
    await using _screen = await render(
      <>
        <div className="h-dvh" data-testid="ecra" />
        <FaixaDeReinicio
          maquinas={[{ ...maquina, nestaApp: true }]}
          reiniciarApp={relaunchApp}
          desistir={desistir}
          podeDesistir={podeDesistir}
        />
      </>,
    );
    await expect
      .poll(() => page.getByRole("alert").element().textContent)
      .toContain("antes-da-reposicao");
    // The screen ends where the strip starts, so nothing is under it.
    await expect
      .poll(() => page.getByTestId("ecra").element().getBoundingClientRect().bottom)
      .toBe(page.getByRole("alert").element().parentElement!.getBoundingClientRect().top);
    await page.getByRole("button", { name: "Restart now" }).click();
    expect(relaunchApp).toHaveBeenCalledOnce();
  }
  await using _screen = await render(
    <FaixaDeReinicio
      maquinas={[{ ...maquina, nestaApp: false }]}
      reiniciarApp={relaunchApp}
      desistir={desistir}
      podeDesistir={podeDesistir}
    />,
  );
  await expect
    .poll(() => page.getByRole("alert").element().textContent)
    .toContain("quit the app and open it again");
  expect(page.getByRole("button", { name: "Restart now" }).elements()).toHaveLength(0);

  // Giving up asks first, and "Cancel" changes nothing.
  await page.getByRole("button", { name: "Give up this restore" }).click();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect.poll(() => page.getByRole("alertdialog").elements()).toHaveLength(0);
  expect(desistir).not.toHaveBeenCalled();
  await page.getByRole("button", { name: "Give up this restore" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Give up this restore" }).click();
  expect(desistir).toHaveBeenCalledExactlyOnceWith("casa");
});
