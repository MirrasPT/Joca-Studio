import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodeURL from "node:url";
import { describe, expect, it } from "vite-plus/test";

const require = NodeModule.createRequire(import.meta.url);
const babel = require(
  require.resolve("@babel/core", { paths: [require.resolve("babel-preset-expo/package.json")] }),
);
const ecra = NodeURL.fileURLToPath(new URL("../../Ecra.tsx", import.meta.url));

const compilar = (codigo: string): string =>
  babel.transformSync(codigo, {
    babelrc: false,
    configFile: false,
    filename: ecra,
    plugins: [require("./plugin-babel.cjs")],
    parserOpts: { plugins: ["jsx", "typescript"] },
  }).code;

describe("frases do GT com valores", () => {
  it("deixa o texto e os valores de um <T> como estão, para o GT os traduzir por posição", () => {
    const codigo = compilar("const a = <T>on <Var>{label}</Var></T>;");
    expect(codigo).toContain("<T>on <Var>");
    expect(codigo).not.toContain("_joca_n");
  });

  it("continua a traduzir o texto que é um valor", () => {
    const codigo = compilar(
      'const a = <T>Saved <Var>{n === 1 ? "one file" : "many files"}</Var></T>;',
    );
    expect(codigo).toContain('_joca_t("one file")');
  });

  it("continua a juntar o texto e os valores fora de um <T>", () => {
    expect(compilar("const a = <Text>Delete {name} now</Text>;")).toContain("_joca_n(");
  });
});

it("diz «chat» nas mensagens do GT sem mudar a chave nem o código", () => {
  const codigo = compilar(
    'const a = [gt({ $_hash: "h1", $_tree: ["Move ", ["threads"], " thread"] }), send("thread.turn.start")];',
  );
  expect(codigo).toContain('["Move ", ["threads"], " chat"]');
  expect(codigo).toContain('$_hash: "h1"');
  expect(codigo).toContain('"thread.turn.start"');
});

// The value is only translated when its name says it is an error: `mensagem.texto` did not.
it("traduz os erros do cofre nos pagamentos, antes e depois de lida a lista", () => {
  const seccao = new URL("../cofre/SeccaoPagamentos.tsx", import.meta.url);
  const codigo = compilar(NodeFS.readFileSync(NodeURL.fileURLToPath(seccao), "utf8"));
  expect(codigo.match(/_joca_d\(erro\)/g)).toHaveLength(2);
});
