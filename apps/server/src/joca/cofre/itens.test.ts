import { assert, it } from "@effect/vitest";

import {
  codigoTotp,
  escolherItem,
  guardarItem,
  lerSegredoTotp,
  mostrarItem,
  vistaDoItem,
} from "./itens.ts";
import type { ItemGuardado } from "./tipos.ts";

const base32 = (texto: string) => {
  let bits = "";
  for (const byte of Buffer.from(texto)) bits += byte.toString(2).padStart(8, "0");
  return (bits.match(/.{1,5}/g) ?? [])
    .map((grupo) => "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"[parseInt(grupo.padEnd(5, "0"), 2)])
    .join("");
};

// RFC 6238, appendix B.
it("gives the codes of the RFC 6238 test vectors", () => {
  const semente = "1234567890";
  const chaves = {
    SHA1: semente.repeat(2),
    SHA256: `${semente.repeat(3)}12`,
    SHA512: `${semente.repeat(6)}1234`,
  };
  const vetores = [
    [59, "94287082", "46119246", "90693936"],
    [1111111109, "07081804", "68084774", "25091201"],
    [20000000000, "65353130", "77737706", "47863826"],
  ] as const;
  for (const [segundos, sha1, sha256, sha512] of vetores) {
    for (const [algoritmo, esperado] of [
      ["SHA1", sha1],
      ["SHA256", sha256],
      ["SHA512", sha512],
    ] as const) {
      const segredo = lerSegredoTotp(
        `otpauth://totp/Loja:maria?secret=${base32(chaves[algoritmo])}&digits=8&algorithm=${algoritmo}`,
      )!;
      assert.strictEqual(codigoTotp(segredo, segundos * 1000).codigo, esperado);
    }
  }
  assert.isNull(lerSegredoTotp("not a key!"));
});

const guardado = (input: Parameters<typeof guardarItem>[1]): ItemGuardado => {
  const feito = guardarItem({ itens: [] }, input, "2026-12-22T10:00:00.000Z", () => "i1");
  assert.isTrue(feito.ok);
  return (feito as Extract<typeof feito, { ok: true }>).item;
};

it("gives a value only to the exact site of the item, and never shows it in the list", () => {
  const pin = guardado({ kind: "pin", label: "Banco", sites: ["banco.test"], secret: "7391" });
  const pedir = (origin: string) => escolherItem([pin], { kind: "pin", origin, campos: [] }, 0);
  assert.deepInclude(pedir("https://banco.test"), { ok: true, valores: ["7391"] });
  for (const origin of [
    "http://banco.test",
    "https://www.banco.test",
    "https://banco.test.mau.test",
    "https://banco.test:8443",
  ]) {
    assert.deepStrictEqual(pedir(origin), { ok: false, reason: "siteNotAllowed" });
  }
  assert.notInclude(JSON.stringify(vistaDoItem(pin)), "7391");
});

it("takes only websites, says which of the others is not one, and widens nothing", () => {
  const guardar = (sites: ReadonlyArray<string>, lingua?: "pt" | "en") =>
    guardarItem(
      { itens: [] },
      { kind: "pin", label: "Portão", sites, secret: "7391" },
      "2026-12-22T10:00:00.000Z",
      () => "i1",
      lingua,
    );
  // «isto não é um site, ftp://x, *» as the screens split it.
  assert.deepInclude(guardar(["loja.pt", "isto", "não", "é", "um", "site", "ftp://x", "*"]), {
    ok: false,
    motivo: "invalid",
    detalhe:
      "Not a website address: “isto”, “não”, “é”, “um”, “site”, “ftp://x”, “*”. Write it like example.com.",
  });
  assert.deepInclude(guardar(["*"], "pt"), {
    detalhe: "Não é o endereço de um site: «*». Escreve-o como exemplo.pt.",
  });
  for (const mau of [
    "*.banco.pt",
    "banco..pt",
    "maria@gmail.com",
    "mailto:maria@gmail.com",
    "ftp://ftp.banco.pt",
    "file:///etc/hosts",
    "1234",
    "24.12",
    "127.1",
    "https://",
    "loja.pt\n.mau.exemplo",
    "loja\tmau.pt",
  ]) {
    assert.isFalse(guardar([mau]).ok, mau);
  }
  const sites = {
    "GitHub.com": "https://github.com",
    "HTTPS://Loja.PT:443/conta?x=1": "https://loja.pt",
    "http://loja.pt:8080": "http://loja.pt:8080",
    "joão.pt": "https://xn--joo-nla.pt",
    localhost: "https://localhost",
    "localhost:5173": "https://localhost:5173",
    "http://127.0.0.1:3000": "http://127.0.0.1:3000",
    "192.168.1.1": "https://192.168.1.1",
    "[::1]:8443": "https://[::1]:8443",
    "nas.local": "https://nas.local",
    "http://nas": "http://nas",
    "router:8080": "https://router:8080",
  };
  for (const [escrito, origem] of Object.entries(sites)) {
    const feito = guardar([escrito]);
    assert.deepStrictEqual(feito.ok && feito.item.sites, [origem], escrito);
  }
});

it("shows the code of the moment and never the setup key", () => {
  const secret = base32("12345678901234567890");
  const item = guardado({ kind: "totp", label: "Loja", sites: [], secret });
  assert.notInclude(JSON.stringify([mostrarItem(item, 59_000), vistaDoItem(item)]), secret);
  assert.strictEqual(mostrarItem(item, 59_000).secret, "287082");
});
