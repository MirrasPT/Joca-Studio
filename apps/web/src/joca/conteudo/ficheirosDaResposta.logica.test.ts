import { expect, it } from "vite-plus/test";

import { filesInAnswer } from "./ficheirosDaResposta.logica";

it("shows each linked document once, and leaves code and web links alone", () => {
  const files = filesInAnswer(
    [
      "[Contas](docs/contas.xlsx) e outra vez [contas](docs/contas.xlsx)",
      "[código](src/main.ts) [site](https://exemplo.pt/a.pdf) ![foto](foto.png)",
      "[Fora](/home/dev/fora.zip)",
    ].join("\n"),
    "/home/dev/projeto",
  );
  expect(files.map(({ name, kind, resourceRef }) => [name, kind, resourceRef._tag])).toEqual([
    ["contas.xlsx", "office", "workspace-file"],
    ["fora.zip", "archive", "media-file"],
  ]);
});
