import { expect, it } from "vite-plus/test";

// @ts-expect-error -- a build script, with no types of its own.
import { frasesDoEcra, porDecidir } from "../../../../../joca/i18n/sitios-da-web.mjs";
import { criarTradutor, type DicionarioJson } from "./dicionario";
import marcaEn from "./marca-en.json";
import marcaServidor from "./marca-servidor.json";
import pt from "./pt-PT.json";

// The translator only sees the page, so each place that shows a name or a text says whose it is:
// `data-joca-sem-traducao` for a person's or a program's, `joca/i18n/textos-da-app.txt` for the app's.
// Texts passed as arguments have their own list, `joca/i18n/argumentos-tal-como-estao.txt`.
// Read when the file loads: parsing every web source takes longer than a test may on a busy machine.
const faltas = porDecidir();
const frases: string[] = frasesDoEcra();

it("has a decision for every place that shows a name or a text", () => {
  expect(faltas).toEqual({ novos: [], velhos: [] });
});

// Notices are not translated on screen, so what `textoDoEcra` is given has to be known to it.
it("says every phrase handed to `textoDoEcra` in Portuguese, and none as a T3 thread", () => {
  const marca = [marcaEn as DicionarioJson, marcaServidor as DicionarioJson];
  const ingles = criarTradutor(...marca);
  const portugues = criarTradutor(...marca, pt as DicionarioJson);
  expect(frases.length).toBeGreaterThan(0);
  expect(frases.filter((frase) => portugues(frase) === null)).toEqual([]);
  expect(frases.map((f) => ingles(f) ?? f).filter((f) => /\bthreads?\b|\bT3\b/i.test(f))).toEqual(
    [],
  );
});
