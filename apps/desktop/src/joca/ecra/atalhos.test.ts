import { expect, it } from "vite-plus/test";

import { criarAtalhosDoEcra } from "./atalhos.ts";

function preparar() {
  const feito: Array<string> = [];
  let ativa: { sessionId: string; tracker: { mark: () => void } } | null = null;
  const atalhos = criarAtalhosDoEcra({
    ativa: () => ativa,
    revelar: () => feito.push("frente"),
  });
  return {
    atalhos,
    feito,
    gravar: (sessionId: string) => {
      ativa = { sessionId, tracker: { mark: () => feito.push("marca") } };
    },
  };
}

it("marks only while recording", () => {
  const { atalhos, feito, gravar } = preparar();
  atalhos.aoAtalho({ command: "joca.screen.mark", phase: "down" });
  expect(feito).toEqual([]);
  gravar("a");
  atalhos.aoAtalho({ command: "joca.screen.mark", phase: "down" });
  atalhos.aoAtalho({ command: "joca.screen.mark", phase: "up" });
  expect(feito).toEqual(["marca"]);
});

it("brings the app forward at once to choose, and only after stopping when recording", () => {
  const { atalhos, feito, gravar } = preparar();
  atalhos.aoAtalho({ command: "joca.screen.record", phase: "down" });
  expect(feito).toEqual(["frente"]);
  gravar("a");
  // Letting go or changing the keys while they are held does nothing to the recording.
  atalhos.aoAtalho({ command: "joca.screen.record", phase: "cancel" });
  atalhos.acabou("a");
  expect(feito).toEqual(["frente"]);
  atalhos.aoAtalho({ command: "joca.screen.record", phase: "down" });
  expect(feito).toEqual(["frente"]);
  atalhos.acabou("a");
  atalhos.acabou("a");
  expect(feito).toEqual(["frente", "frente"]);
});
