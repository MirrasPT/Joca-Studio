import { expect, it } from "vite-plus/test";

import { estadoAntesDeDesligar, estadoDoAssistente } from "./estado";

it("says the most urgent thing about an assistant", () => {
  const base = {
    state: "ready",
    ligada: true,
    suspenso: false,
    mudou: false,
    aApagar: false,
    pedidos: 0,
    chat: null,
  } as const;
  const tudo = { ...base, suspenso: true, pedidos: 2, chat: "trabalhar" } as const;
  expect(estadoDoAssistente({ ...tudo, ligada: false })).toBe("desligada");
  expect(estadoDoAssistente({ ...tudo, state: "creating" })).toBe("preparar");
  // One whose deletion stopped halfway says so, whatever else is going on.
  expect(estadoDoAssistente({ ...tudo, state: "deleting" })).toBe("porApagar");
  expect(estadoDoAssistente({ ...tudo, state: "deleting", aApagar: true })).toBe("aApagar");
  expect(estadoDoAssistente(tudo)).toBe("suspenso");
  expect(estadoDoAssistente({ ...tudo, suspenso: false })).toBe("espera");
  expect(estadoDoAssistente({ ...tudo, suspenso: false, mudou: true })).toBe("mudou");
  expect(estadoDoAssistente({ ...base, chat: "espera" })).toBe("espera");
  expect(estadoDoAssistente({ ...base, chat: "trabalhar" })).toBe("trabalhar");
  expect(estadoDoAssistente({ ...base, chat: "porLer" })).toBe("porLer");
  expect(estadoDoAssistente({ ...base, chat: "parado" })).toBe("livre");
  expect(estadoDoAssistente(base)).toBe("livre");

  // Off, the line still says what it was doing; "free" adds nothing.
  expect(estadoAntesDeDesligar({ ...base, ligada: false, chat: "espera" })).toBe("espera");
  expect(estadoAntesDeDesligar({ ...base, ligada: false })).toBeNull();
  expect(estadoAntesDeDesligar({ ...base, chat: "espera" })).toBeNull();
});
