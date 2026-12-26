import { assert, it } from "@effect/vitest";

import {
  comEntradas,
  desfazer,
  entradasAoRepor,
  historicoDe,
  mudadosNoFicheiro,
  type Registo,
} from "./versoes.ts";

const scope = { type: "global" } as const;
const escrever = (registo: Registo | null, entradas: ReadonlyArray<string>, minuto: number) =>
  comEntradas(registo, entradas, { quando: Date.UTC(2026, 11, 23, 10, minuto), limite: 2200 })!;

it("what the memory held before each change can come back", () => {
  const primeira = escrever(null, ["Um", "Dois"], 0);
  assert.strictEqual(escrever(primeira, ["Dois", "Um"], 1), primeira);
  const segunda = escrever(primeira, ["Três"], 1);
  // In the same millisecond, and still with a name of its own.
  const terceira = escrever(segunda, [], 1);
  const { previous } = historicoDe(terceira, 2200);
  assert.deepEqual(
    previous.map(({ entries }) => entries),
    [["Três"], ["Um", "Dois"]],
  );
  assert.strictEqual(new Set(previous.map(({ id }) => id)).size, 2);
  assert.deepEqual(entradasAoRepor(terceira, previous[1]!.id, []), ["Um", "Dois"]);
});

const corrigido = (de: string, para: string) =>
  mudadosNoFicheiro(escrever(null, [de], 0), [de], [para]).length === 1;

it("two facts that only read alike are never one fact put right", () => {
  const pares = [
    ["O João recebe às 9 horas", "O Rui recebe às 9 horas"],
    ["A Ana faz anos a 3 de maio", "A Marta faz anos a 12 de maio"],
    ["O cliente Aurora paga a 30 dias", "O cliente Prado paga a 60 dias"],
    ["O projeto Farol usa Laravel", "O projeto Moinho usa Laravel"],
    ["Prefere respostas curtas", "Prefere reuniões curtas"],
    // One letter apart, and still another person or thing.
    ["A Marta paga a 30 dias", "A Maria paga a 60 dias"],
    ["A Dina vive no Porto", "A Diana vive no Porto"],
    ["Tem um filho", "Tem uma filha"],
    ["O sócio trata das faturas", "A sócia trata das faturas"],
    ["Usa C++ no jogo", "Usa C# no jogo"],
    ["Gosta de café", "Gosta de café sem açúcar"],
  ] as const;
  assert.deepEqual(
    pares.filter(([de, para]) => corrigido(de, para)),
    [],
  );
});

it("a number or a slip of the keyboard put right is the same fact", () => {
  const pares = [
    ["O resumo do dia chega às 8 da manhã", "O resumo do dia chega às 12 da manhã"],
    ["A reunião é às 9:30, na sala 2", "A reunião é às 10h00, na sala 4"],
    ["Prefere repostas curtas", "Prefere respostas curtas"],
    ["Prefere respostas crutas", "Prefere respostas curtas"],
    ["Prefere resposfas curtas", "Prefere respostas curtas"],
    ["Vive em Lisbao", "Vive em Lisboa"],
    ["a reuniao e as 9", "A reunião é às 9."],
  ] as const;
  assert.deepEqual(
    pares.filter(([de, para]) => !corrigido(de, para)),
    [],
  );
});

it("a text the memory already held is an old file, not a correction", () => {
  const depois = escrever(escrever(null, ["O resumo chega às 9"], 0), ["O resumo chega às 7"], 1);
  assert.deepEqual(mudadosNoFicheiro(depois, ["O resumo chega às 7"], ["O resumo chega às 9"]), []);
});

it("undoing puts back all that still can, and says what could not", () => {
  const cabe = () => true;
  const mudanca = { scope, added: ["A", "B"], removed: ["X"] };
  // B was deleted since: X comes back all the same.
  assert.deepEqual(desfazer(["A", "C"], mudanca, cabe), {
    entradas: ["C", "X"],
    edicoes: [],
    falta: [],
  });
  const edicao = { scope, added: [], removed: [], edited: [{ from: "velho", to: "novo" }] };
  assert.deepEqual(desfazer(["A", "novo"], edicao, cabe).entradas, ["A", "velho"]);
  // Edited again after: the old text does not come back next to the new one.
  assert.deepEqual(desfazer(["A", "mais novo"], edicao, cabe), {
    entradas: ["A", "mais novo"],
    edicoes: [],
    falta: ["velho"],
  });
  assert.deepEqual(desfazer(["A"], mudanca, (novas) => !novas.includes("X")).falta, ["X"]);
});

it("versions never hold a password, and going back to one keeps the one the memory has", () => {
  const segredo = "A senha do wifi é Xp2026inventada";
  const um = escrever(null, ["Um"], 0);
  const dois = escrever(um, ["Um", segredo], 1);
  const tres = escrever(dois, ["Dois", segredo], 2);
  const { previous } = historicoDe(tres, 2200);
  assert.deepEqual(
    previous.map(({ entries }) => entries),
    [["Um"]],
  );
  assert.deepEqual(entradasAoRepor(tres, previous[0]!.id, ["Dois", segredo]), ["Um", segredo]);
});

it("a fact that only speaks of a password is kept like any other", () => {
  const fala = "O login do site pede sempre a password e um código por SMS";
  const um = escrever(null, [fala], 0);
  const dois = escrever(um, [], 1);
  assert.deepEqual(
    historicoDe(dois, 2200).previous.map(({ entries }) => entries),
    [[fala]],
  );
});

it("a password written the short way stays out of the versions too", () => {
  for (const segredo of [
    "Wifi casa, pass: Abc12345",
    "Password do router: abacaxi",
    "pwd = Xp2026inventada",
    "Credenciais do FTP: fulano Xp2026inventada",
    "A palavra-passe do wifi é abacate",
    "A minha palavra-passe do email é verao-na-praia",
    "Wifi casa, pass Abc12345",
  ]) {
    const um = escrever(null, [segredo], 0);
    assert.deepEqual(historicoDe(escrever(um, [], 1), 2200).previous, [], segredo);
  }
});

it("what only looks like one is kept", () => {
  for (const facto of [
    "Boarding pass: TP1234",
    "pwd: /var/www/site2",
    "Password do site: Bitwarden",
    "A senha do wifi é obrigatória",
    "A palavra-passe do router é a mesma",
    "The password for staging was changed",
    "The password of the site was reset",
    "A password do servidor é encriptada",
  ]) {
    const um = escrever(null, [facto], 0);
    assert.lengthOf(historicoDe(escrever(um, [], 1), 2200).previous, 1, facto);
  }
});
