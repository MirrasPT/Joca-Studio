import { expect, it } from "vite-plus/test";

import { escrever, lerEdicao } from "./edicao";

it("keeps what was written when another device saves something else", () => {
  let edicao = escrever(null, "Short answers.", "My text");
  edicao = escrever(edicao, "Short answers.", "My text, longer");
  expect(lerEdicao(edicao, "Short answers.")).toEqual({
    valor: "My text, longer",
    mudou: true,
    conflito: false,
  });

  expect(lerEdicao(edicao, "Answers in verse.")).toEqual({
    valor: "My text, longer",
    mudou: true,
    conflito: true,
  });
  // Writing on does not settle it: only a choice between the two does.
  edicao = escrever(edicao, "Answers in verse.", "My text, even longer");
  expect(lerEdicao(edicao, "Answers in verse.").conflito).toBe(true);
});

it("has nothing to settle when both devices end up with the same text", () => {
  const edicao = escrever(null, "Short answers.", "Answers in verse.");
  expect(lerEdicao(edicao, "Answers in verse.")).toEqual({
    valor: "Answers in verse.",
    mudou: false,
    conflito: false,
  });
  // What is written next starts from the new version.
  expect(
    lerEdicao(escrever(edicao, "Answers in verse.", "In prose."), "Answers in verse."),
  ).toEqual({ valor: "In prose.", mudou: true, conflito: false });
});
