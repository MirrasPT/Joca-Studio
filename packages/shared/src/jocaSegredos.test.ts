// JOCA: MEM
import { describe, expect, it } from "vite-plus/test";

import { taparSegredos, temSegredo } from "./jocaSegredos.ts";

/** Ordinary sentences the rules once took for a password, a PIN or a key. */
const NAO_E_SEGREDO = [
  "Test pass: 973/975",
  "O exame de condução deu pass: 18/20",
  "Build pass: 100% em 3 min",
  "A045 é a minha senha nas finanças",
  "A senha das finanças é A045",
  "O código do cartão de fidelidade é 123456789",
  "O código do cartão de sócio é 004512",
  "O código do cartão de cliente é 7781203",
  "O código da porta 1234 da garagem mudou",
  "Os orçamentos estão na pasta sk-orcamento-telhados-2026-versao-final",
  "Gosta de chá às 17h",
  "A password do servidor é aleatória.",
  "A senha da app é biométrica.",
  "A senha do email é diária.",
  "A senha do portal é mensal.",
  "A senha do portal é trimestral",
  "A password do WordPress é automática.",
  "A password do ERP é alfanumérica",
  "A senha do serviço é provisória",
  "A password do NAS é configurável",
  "A password do site é connosco.",
  "The password for the portal is mandatory.",
  "The password for the kiosk is daily",
  "Password do cliente: perguntar.",
  "Password da VPN: confirmar",
  "Senha: definir",
  "Palavra-passe: esquecida, pedir nova ao suporte",
  "A password do painel é comum.",
  "A senha do cliente é privativa.",
  "Reset password: https://loja.pt/u/123",
  "Change password: www.exemplo.pt/conta",
  "A senha da reunião é Zoom",
  "Set up password access to server01",
  "Changed the password policy to 12characters",
  "My password is expired",
  "My password is personal",
  // One figure away from a card, a phone, an account, a tracking number and a time.
  "O cartão de testes é 4111 1111 1111 1112",
  "Lote 12:4111111111111111",
  "Liga para o 00351 912 345 678",
  "O IBAN é PT50 0002 0123 1234 5678 9015 4",
  "A encomenda 4111111111111111-A chegou",
  "O EAN é 5601234567890",
  "O IMEI é 490154203237518",
  "O registo é de 1766570400000000000",
  "O PUK tem 8 dígitos",
  "O PUK está no cofre",
];

const E_SEGREDO = [
  "O código do cartão é 4821",
  // A year and a PIN look the same.
  "O PIN do projeto é 2026.",
  "A password do blog é Portugal2026",
  "A palavra-passe do wifi é abacate",
  "Password do router: abacaxi",
  "A minha palavra-passe do email é verao-na-praia",
  "The password of the router is summer",
  "Password: summer",
  "Mudei a password para Abacaxi77",
  "Changed the wifi password to Sunny2027x",
  "pw: Xp2026inv",
  "O código do cofre é 12 34 56",
  "My password is sunflower",
  "O cartão é 4111 1111 1111 1111",
  "cartão:4111111111111111",
  "cartao=4111 1111 1111 1111",
  "Paga com 5555-5555-5555-4444, validade 12/29",
  "Amex 378282246310005",
  "4111 1111 1111 1111 12/29",
  "O PUK do SIM é 83920174",
  "PUK: 83920174",
  `Usa sk-proj-a1-b2_c3-${"Ab3d".repeat(8)}`,
  `Usa sk-ant-api03-${"Zz9y".repeat(20)}`,
  `Usa sk-${"a1".repeat(16)}`,
];

describe("temSegredo", () => {
  it("takes none of the ordinary sentences for a secret", () => {
    expect(NAO_E_SEGREDO.filter(temSegredo)).toEqual([]);
  });

  it("finds every password, PIN and key", () => {
    expect(E_SEGREDO.filter((texto) => !temSegredo(texto))).toEqual([]);
  });
});

describe("taparSegredos", () => {
  const tapar = (texto: string) => taparSegredos(texto, "[segredo]");

  it("hides the sentence, line or member with the secret and leaves the others", () => {
    expect(
      tapar("Tudo bem. A palavra-passe do banco é Xp!2026-abacate.\nMora no Porto. PIN 4821"),
    ).toBe("Tudo bem. [segredo]\nMora no Porto. [segredo]");
    expect(tapar('{"nota":"ok","pin":"4821"}')).toBe('{"nota":"ok",[segredo]');
  });

  it("hides everything when the secret only shows across the pieces", () => {
    expect(tapar("Girassol2026\né a password")).toBe("[segredo]");
  });

  it("leaves what has none, or was already hidden", () => {
    for (const texto of [
      '{"locator":"#senha","text":"[texto: 10 caracteres]"}',
      "git push -u origin main && grep -rn password src/",
      'git commit -m "fix: reset password page"',
      "login password=[segredo] ok",
      "cli --password [segredo] -h db",
    ]) {
      expect(tapar(texto)).toBe(texto);
    }
  });
});
