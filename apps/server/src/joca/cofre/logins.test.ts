// JOCA: COFRE-SRV
import { assert, describe, it } from "@effect/vitest";

import {
  escolherParaPreencher,
  guardarCredencial,
  juntarImportadas,
  type Logins,
  ofertaPara,
  origemPreenchivel,
} from "./logins.ts";
import type { CofreGuardado } from "./tipos.ts";
import { reporVersao, versoesDe, verVersao } from "./versoes.ts";

const vazio: Logins = { logins: [], nunca: [] };
let contador = 0;
const novoId = () => `e${++contador}`;
const loja = { origin: "https://loja.test", username: "maria", password: "Hunter2-Teste" };

describe("logins no cofre do servidor", () => {
  it("fills only an exact origin and asks to choose between several users", () => {
    const um = guardarCredencial(vazio, loja, 1, novoId);
    const dois = guardarCredencial(um, { ...loja, username: "joao" }, 2, novoId);
    assert.isTrue(escolherParaPreencher(um, "https://loja.test", {}).ok);
    assert.isFalse(escolherParaPreencher(um, "http://loja.test", {}).ok);
    assert.isFalse(escolherParaPreencher(um, "https://sub.loja.test", {}).ok);
    const ambiguo = escolherParaPreencher(dois, "https://loja.test", {});
    assert.deepStrictEqual(ambiguo, {
      ok: false,
      reason: "ambiguous",
      usernames: ["maria", "joao"],
    });
    assert.isFalse(origemPreenchivel("null"));
    assert.isFalse(origemPreenchivel("https://loja.test/caminho"));
  });

  it("never fills an address that only looks like the login's", () => {
    const banco = guardarCredencial(
      vazio,
      { ...loja, origin: "https://banco.exemplo.pt" },
      1,
      novoId,
    );
    const id = banco.logins[0]!.id;
    for (const endereco of [
      "https://banco.exemplo.pt.mau.example/",
      "https://banco.exemplo.pt@mau.example/",
      "https://banco-exemplo.pt/",
      "https://exemplo.pt/",
      "https://www.banco.exemplo.pt/",
      "https://banco.exemplo.pt./",
      "https://banco.exemplo.pt:8443/",
      "http://banco.exemplo.pt/",
      // The second letter is Cyrillic.
      "https://bаnco.exemplo.pt/",
    ]) {
      const { origin } = new URL(endereco);
      assert.deepStrictEqual(escolherParaPreencher(banco, origin, {}), {
        ok: false,
        reason: "noLogin",
      });
      // Nor when the app names the entry itself.
      assert.isFalse(escolherParaPreencher(banco, origin, { id }).ok);
    }
    assert.isTrue(escolherParaPreencher(banco, "https://banco.exemplo.pt", { id }).ok);
  });

  it("offers to save only what is new or changed, and never for a site in Never", () => {
    const um = guardarCredencial(vazio, loja, 1, novoId);
    assert.isUndefined(ofertaPara(um, loja));
    assert.strictEqual(ofertaPara(um, { ...loja, password: "outra" }), "atualizar");
    assert.isUndefined(ofertaPara({ ...um, nunca: [loja.origin] }, { ...loja, username: "x" }));
  });

  it("imports twice without duplicating", () => {
    const entradas = [{ ...loja, alteradaEm: 5 }];
    const primeira = juntarImportadas(vazio, entradas, 10, novoId);
    assert.deepStrictEqual(primeira.contagem, { imported: 1, updated: 0, kept: 0 });
    const segunda = juntarImportadas(primeira.cofre, entradas, 20, novoId);
    assert.deepStrictEqual(segunda.contagem, { imported: 0, updated: 0, kept: 1 });
    assert.strictEqual(segunda.cofre.logins.length, 1);
  });
});

it("old versions saved without a name of their own open and come back one by one", () => {
  const cofre = {
    logins: [
      {
        id: "l1",
        ...loja,
        password: "Atual-Teste",
        createdAt: 1,
        updatedAt: 5,
        anteriores: [
          { ate: 5, username: loja.username, password: "Segunda-Teste" },
          { ate: 5, username: loja.username, password: "Primeira-Teste" },
        ],
      },
    ],
    nunca: [],
    cartoes: [],
  } as unknown as CofreGuardado;
  const nomes = versoesDe(cofre)[0]!.versions.map(({ version }) => version);
  assert.strictEqual(new Set(nomes).size, 2);
  assert.strictEqual(verVersao(cofre, "l1", nomes[1]!, 0)?.secret, "Primeira-Teste");

  const reposto = reporVersao(cofre, "l1", nomes[1]!, 5, "1970-01-01T00:00:00.005Z");
  if (!reposto.ok) return assert.fail("not restored");
  const depois = versoesDe(reposto.cofre)[0]!.versions.map(({ version }) => version);
  assert.strictEqual(new Set(depois).size, 3);
  // The older ones keep the names they had.
  assert.includeMembers(depois, [...nomes]);
  assert.strictEqual(verVersao(reposto.cofre, "l1", nomes[0]!, 0)?.secret, "Segunda-Teste");
});
