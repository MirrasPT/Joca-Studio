import { EnvironmentId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { render } from "../../../test/render";
import { CatalogoMcp } from "./CatalogoMcp";

it("shows the address TryPost will be kept with before saving it", async () => {
  const onGravar = vi.fn(async () => true);
  await using screen = await render(
    <CatalogoMcp
      environmentId={EnvironmentId.make("env-1")}
      servidores={{}}
      contasGoogle={[]}
      gwsInstalado
      naGuia
      onGravar={onGravar}
      onEntrarGoogle={async () => {}}
    />,
  );
  await userEvent.fill(screen.getByRole("searchbox"), "trypost");
  await userEvent.click(screen.getByRole("button", { name: "Add", exact: true }));
  const campo = screen.getByRole("textbox", { name: "Address" });
  // The page the browser was on, copied from its address bar.
  await userEvent.fill(campo, "https://exemplo.pt/calendar");
  await expect.element(screen.getByText("https://exemplo.pt/calendar/mcp/trypost")).toBeVisible();
  expect(onGravar).not.toHaveBeenCalled();

  await userEvent.fill(campo, "https://exemplo.pt");
  await expect
    .element(screen.getByText("https://exemplo.pt/mcp/trypost", { exact: true }))
    .toBeVisible();
  await userEvent.click(screen.getByRole("dialog").getByRole("button", { name: "Add" }));
  await vi.waitFor(() =>
    expect(onGravar).toHaveBeenCalledWith(
      "trypost",
      expect.objectContaining({
        transport: { type: "http", url: "https://exemplo.pt/mcp/trypost", headers: [] },
      }),
    ),
  );
});
