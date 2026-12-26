import { expect, it } from "vite-plus/test";

import { deveBloquearNavegacao } from "./janela";

it("lets the JOCA window stay on its own route and blocks every other one", () => {
  expect(deveBloquearNavegacao("/joca")).toBe(false);
  expect(deveBloquearNavegacao("/")).toBe(true);
  expect(deveBloquearNavegacao("/settings")).toBe(true);
  expect(deveBloquearNavegacao("/$env/$thread")).toBe(true);
});
