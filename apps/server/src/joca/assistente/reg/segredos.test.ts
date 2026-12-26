// JOCA: REG
import { describe, expect, it } from "vite-plus/test";

import {
  limparArgumentos,
  limparArgumentosParaRegisto,
  limparParaRegisto,
  limparSegredos,
} from "./segredos.ts";

const PROIBIDOS = ["hunter2", "sk-TESTE-1234567890", "4242", "abc.def.ghi", "xyz", "MIIEvQ"];

const SUJOS = [
  "login password=hunter2 ok",
  '{"apiKey":"sk-TESTE-1234567890"}',
  "cartão 4242 4242 4242 4242 a pagar",
  "cartão 4242-4242-4242-4242",
  "cvc: 123",
  "curl -H 'Authorization: Bearer abc.def.ghi' https://api.test",
  "jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJl",
  "-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBg\n-----END PRIVATE KEY-----",
  "abrir https://loja.test/pagar?token=xyz&page=2",
  "ghp_abcdefghijklmnopqrstuvwxyz0123",
  "AIzaSyAbcdefghijklmnopqrstuvwx",
];

describe("limparSegredos", () => {
  it("never leaves a known secret in the text", () => {
    const limpo = SUJOS.map(limparSegredos).join("\n");
    for (const proibido of PROIBIDOS) expect(limpo).not.toContain(proibido);
    expect(limpo).not.toContain("ghp_abc");
    expect(limpo).not.toContain("AIzaSy");
    expect(limparSegredos("cvc: 123")).toBe("cvc: [segredo]");
    expect(limparSegredos("cartão 4242 4242 4242 4242")).toBe("cartão [cartão]");
    expect(limparSegredos("?token=xyz&page=2")).toBe("?token=[segredo]&page=2");
  });

  it("hides whole header values, credentials in URLs and curl users, and camelCase names", () => {
    expect(limparSegredos("curl -H 'Authorization: Basic dXNlcjpodW50ZXIy' x")).toBe(
      "curl -H 'Authorization: [segredo]' x",
    );
    expect(limparSegredos("Proxy-Authorization: Basic dXNlcjpodW50ZXIy")).toBe(
      "Proxy-Authorization: [segredo]",
    );
    expect(limparSegredos("git push https://user:hunter2@github.com/x.git")).toBe(
      "git push https://user:[segredo]@github.com/x.git",
    );
    expect(limparSegredos("curl -u admin:hunter2 x")).toBe("curl -u admin:[segredo] x");
    expect(limparSegredos("curl --user admin:hunter2 x")).toBe("curl --user admin:[segredo] x");
    for (const nome of [
      "accessToken",
      "refreshToken",
      "idToken",
      "clientSecret",
      "csrftoken",
      "MYAPIKEY",
    ]) {
      expect(limparSegredos(`{"${nome}":"abc123secret"}`)).toBe(`{"${nome}":"[segredo]"}`);
    }
    expect(limparSegredos("maxTokens: 5")).toBe("maxTokens: 5");
    expect(limparSegredos("STRIPE_SECRET_KEY=sk_live_51HabcdEFGHijklMNOP")).toBe(
      "STRIPE_SECRET_KEY=[segredo]",
    );
    expect(limparSegredos("AWS_SECRET_ACCESS_KEY=wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY")).toBe(
      "AWS_SECRET_ACCESS_KEY=[segredo]",
    );
    expect(limparSegredos("DB_PASSWORD_PROD=hunter2")).toBe("DB_PASSWORD_PROD=[segredo]");
    expect(limparSegredos("MY_SECRET_VALUE=abc123")).toBe("MY_SECRET_VALUE=[segredo]");
    expect(limparSegredos("mysql --password hunter2 -h db")).toBe(
      "mysql --password [segredo] -h db",
    );
    expect(limparSegredos("cli --token abcdef123")).toBe("cli --token [segredo]");
    expect(limparSegredos("appPassword: abcd efgh ijkl mnop")).toBe("appPassword: [segredo]");
    expect(limparSegredos("chave rk_live_abcdefgh12345678 e sk_test_abcdefgh1234")).toBe(
      "chave [segredo] e [segredo]",
    );
    expect(limparSegredos("cartão 4242.4242.4242.4242")).toBe("cartão [cartão]");
    expect(limparSegredos("cvv 123")).toBe("cvv [segredo]");
    expect(limparSegredos("git push -u origin main")).toBe("git push -u origin main");
  });

  it("never hides a command that is where a secret would be, nor the secret beside it", () => {
    expect(limparSegredos("rm -rf ../v --password $(rm -rf ~/x)")).toBe(
      "rm -rf ../v --password $(rm -rf ~/x)",
    );
    expect(limparSegredos("x --token=`rm -rf ~/x`")).toBe("x --token=`rm -rf ~/x`");
    expect(limparSegredos("app_password=hunter2 && rm -rf ~/x")).toBe(
      "app_password=[segredo] && rm -rf ~/x",
    );
    for (const comando of [
      "--password abc$(rm -rf ~/x)",
      "--password 'abc$(rm -rf ~/x)'",
      "password=abc$( rm -rf ~/x)",
      "password=abc`rm -rf ~/x`",
      "password=abc;rm -rf ~/x",
      "--password abc|rm -rf ~/x",
      "--password abc>(rm -rf ~/x)",
      "sshpass -p abc&rm -rf ~/x",
      "mysql -pabc;rm -rf ~/x",
      'bash -c "password=abc && rm -rf ~/x"',
      'bash -c "cookie=abc; a=1; rm -rf ~/x"',
      "Authorization: Basic abc | rm -rf ~/x",
    ]) {
      const limpo = limparSegredos(comando);
      expect(limpo, comando).toMatch(/\[segredo\].*rm -rf ~\/x/);
      expect(limpo, comando).not.toContain("abc");
      expect(limparSegredos(limpo)).toBe(limpo);
    }
    expect(limparSegredos("curl -H 'Cookie: a=abc; b=def' https://exemplo.pt")).toBe(
      "curl -H 'Cookie: [segredo]' https://exemplo.pt",
    );
    for (const segredo of ["hunter2`x", "hunter2$(", "hunter2<("]) {
      expect(limparSegredos(`x --password ${segredo}`)).toBe("x --password [segredo]");
      expect(limparSegredos(`password=${segredo}`)).toBe("password=[segredo]");
    }
  });

  it("keeps ordinary text, dates and short numbers", () => {
    expect(limparSegredos("git push origin main")).toBe("git push origin main");
    expect(limparSegredos("2026-11-30T10:00:00.000Z")).toBe("2026-11-30T10:00:00.000Z");
    expect(limparSegredos("encomenda 12345")).toBe("encomenda 12345");
  });
});

describe("limparParaRegisto", () => {
  it("also hides what is said in words, and only in its sentence", () => {
    expect(limparParaRegisto("Entra no site. A senha do wifi é abacate. Depois sai.")).toBe(
      "Entra no site. [segredo] Depois sai.",
    );
    // What the patterns already hid does not take the rest of the line with it.
    expect(limparParaRegisto("curl -u admin:hunter2 https://api.test/password")).toBe(
      "curl -u admin:[segredo] https://api.test/password",
    );
    expect(limparParaRegisto("DB_PASSWORD=hunter2 pnpm migrate")).toBe(
      "DB_PASSWORD=[segredo] pnpm migrate",
    );
  });

  it("hides before cutting, and a permission request still says what it asks", () => {
    const argumentos = { expression: `${"x".repeat(70)}; login("O PIN é 4821")` };
    expect(limparArgumentosParaRegisto("preview_evaluate", argumentos)).not.toContain("PIN");
    const pedido = { message: "O PIN é 4821" };
    expect(limparArgumentosParaRegisto("t3_thread_send", pedido)).toBe('{"message":"[segredo]"}');
    expect(limparArgumentos("t3_thread_send", pedido)).toBe('{"message":"O PIN é 4821"}');
  });
});

describe("a long line", () => {
  // No clock is read: code that grows with the square of the line takes minutes on each of these and
  // runs into the project's time limit. This one takes a fraction of a second.
  it.each([
    ["values that are no secret", "", "password=$X;"],
    ["switches that are no secret", "", "password=true;"],
    ["empty passwords in addresses", "", "a://a:@"],
    ["values in one address", "", "?token=a&"],
    ["one long name", "", "pass_"],
    ["a run of punctuation", "password=a", ","],
    ["a run of closing braces", "password=a", "}"],
    ["pieces that start like a token", "", "eyJ-"],
    ["one name in many", "", "password=x "],
    ["commands that nothing closes", "", "password=a$(b "],
    ["quoted values with no command after", "", '"password=a" '],
  ])("is read once, with %s", (_, inicio, pedaco) => {
    const texto = `${inicio}${pedaco.repeat(Math.ceil(2_000_000 / pedaco.length))}a`;
    expect(limparSegredos(`${texto} token=inventado`).endsWith(" token=[segredo]")).toBe(true);
  });

  it("still finds what is in it", () => {
    const cheio = "password=$X;".repeat(2000);
    expect(limparSegredos(`${cheio} token=inventado cartão 4242 4242 4242 4242`)).toBe(
      `${cheio} token=[segredo] cartão [cartão]`,
    );
    expect(limparSegredos(`x-eyJhbGciOiJub25lIn0.eyJzdWIiOiIxIn0.c2ln y`)).toBe("x-[segredo] y");
    expect(limparSegredos(`${"pass_".repeat(100)}=inventado`)).toBe(
      `${"pass_".repeat(100)}=[segredo]`,
    );
    expect(limparSegredos("my_secret_2=inventado token-a-b=nada x=[segredo]}")).toBe(
      "my_secret_2=[segredo] token-a-b=nada x=[segredo]}",
    );
  });
});

describe("a password no pattern can cut short", () => {
  const SENHAS = [
    "Zq9(inventadoH",
    "Zq9|inventadoH",
    "Zq9<inventadoH",
    "Zq9>inventadoH",
    "Zq9;inventadoH",
    "Zq9&inventadoH",
    "Zq9@inventadoH",
    'Zq9"inventadoH',
    "Zq9'inventadoH",
    "Zq9 (com inventadoH",
    "$Zq9inventadoH",
    "Zq9$(inventadoH",
    "Zq9\\inventadoH",
  ];
  const simples = (valor: string) => `'${valor.replaceAll("'", "'\\''")}'`;
  const duplas = (valor: string) => `"${valor.replace(/["\\$`]/g, "\\$&")}"`;
  const SITIOS: ReadonlyArray<(senha: string) => string> = [
    (senha) => `x password=${simples(senha)}; rm -rf ../v7`,
    (senha) => `mysql --password=${simples(senha)} -h db`,
    (senha) => `mysql --password ${duplas(senha)} -h db`,
    (senha) => `sshpass -p ${simples(senha)} ssh casa`,
    (senha) => `$password = ${simples(senha)}`,
    (senha) => `curl -u ${simples(`ana:${senha}`)} https://exemplo.pt`,
    (senha) => `curl -H ${duplas(`X-Api-Key: ${senha}`)} https://exemplo.pt`,
    (senha) => `git push ${simples(`https://ana:${senha}@exemplo.pt/x.git`)} main`,
    (senha) => `bash -lc ${duplas(`mysql --password=${simples(senha)} db`)}`,
    (senha) => JSON.stringify({ command: `mysql --password=${duplas(senha)} db` }),
    (senha) => JSON.stringify({ password: senha, porta: 1 }),
  ];

  it("is hidden whole wherever it is written, and stays hidden when cleaned again", () => {
    for (const sitio of SITIOS) {
      for (const senha of SENHAS) {
        const limpo = limparSegredos(sitio(senha));
        expect(limpo, sitio(senha)).not.toMatch(/Zq9|inventado/);
        expect(limpo).toContain("[segredo]");
        expect(limparSegredos(limpo)).toBe(limpo);
      }
    }
  });

  it("leaves another program's flags alone when mysql is only one of its words", () => {
    for (const comando of [
      "find /var/lib/mysql -name '*.ibd' -print",
      "find . -path ./mysql -prune -o -print",
      "cp -r /var/lib/mysql -preserve",
      "sudo find /etc/mysql -perm 644",
    ]) {
      expect(limparSegredos(comando)).toBe(comando);
    }
    // Run by another program, it is still MySQL's password.
    for (const comando of [
      "docker exec -i db mysql -pZq9inventado loja",
      "sudo -u dev mysql -pZq9inventado",
      "find . -name '*.sql' -exec mysql -pZq9inventado {} +",
      "grep -c x f && /usr/bin/mysql -pZq9inventado",
      "ls $(mysql -pZq9inventado -N -e 'show databases')",
      'find . -name x | xargs sh -c "mysql -pZq9inventado"',
      "cat d.sql > >(mysql -pZq9inventado loja)",
      "grep -v '^--' d.sql > >(mysql -pZq9inventado loja)",
      "tar -xzOf b.tgz d.sql > >(mysql -pZq9inventado loja)",
      "du -sh . > >(mysql -pZq9inventado)",
      "cat (mysql -pZq9inventado -N -e x)",
      "ls @{ a = mysql -pZq9inventado }",
    ]) {
      expect(limparSegredos(comando), comando).not.toMatch(/Zq9|inventado/);
    }
  });

  it("is hidden after a variable and an «@», in PowerShell and glued to MySQL's -p", () => {
    for (const comando of [
      "x --password $A@Zq9inventado",
      "password=$A@Zq9inventado",
      "Set-X -Password 'Zq9 inventado'",
      "pwsh -c \"Set-X -Password 'Zq9inventado'\"",
      "ConvertTo-SecureString 'Zq9inventado' -AsPlainText -Force",
      'ConvertTo-SecureString -String "Zq9 inventado" -AsPlainText -Force',
      "mysql -u root -pZq9inventado loja",
      "mysqldump -u root -pZq9inventado loja > x.sql",
      "mariadb -pZq9inventado",
      "mysqladmin -u root -p'Zq9 inventado' ping",
      "mysql -e 'select 1; select 2' -pZq9inventado",
      "mysql -u root \\\n -pZq9inventado",
      'ssh casa "mysql -pZq9inventado loja"',
      // The first address's value is a variable: it is still asked whether it has an «@».
      'a://:$X\\"a://:\\" secret=@Zq9inventado',
    ]) {
      const limpo = limparSegredos(comando);
      expect(limpo, comando).not.toMatch(/Zq9|inventado/);
      expect(limparSegredos(limpo)).toBe(limpo);
    }
    expect(limparSegredos("mysql -pZq9inventado loja")).toBe("mysql -p[segredo] loja");
  });

  it("hides the password MySQL takes from MYSQL_PWD", () => {
    expect(limparSegredos("MYSQL_PWD=Zq9inventado mysql loja")).not.toMatch(/Zq9|inventado/);
    expect(limparArgumentos("x", { MYSQL_PWD: "Zq9inventado" })).toBe("{}");
  });

  it("goes on being hidden after what an older rule left half hidden", () => {
    expect(limparSegredos("x password='[segredo](inventadoH'; ls")).toBe(
      "x password='[segredo]'; ls",
    );
  });

  it("leaves alone what names a secret without holding it", () => {
    for (const comando of [
      'curl -H "Authorization: Bearer $TOKEN" https://exemplo.pt',
      "GH_TOKEN=$(gh auth token) gh pr list",
      'grep -rn "password=" src',
      "docker run -u 1000:1000 node",
      "DB_PASSWORD=\nMAIL_FROM=ola@exemplo.pt",
      "interface User { email: string; password: string }",
      "open http://localhost:3000/@vite/client",
      "git push https://x-access-token:$GH_TOKEN@github.com/x/y.git",
      "mysql -u root -P3306 loja; mysql -p loja",
      "mysql -u root && mkdir -p dist && ssh -p2222 casa",
      "docker run --name mysql -p3306:3306 mysql:8",
      "mysql -u root -p$MYSQL_ROOT_PASSWORD loja",
      "Set-LocalUser -Name ana -Password $SecurePassword",
      'ConvertTo-SecureString "$env:PASS" -AsPlainText -Force',
    ]) {
      expect(limparSegredos(comando)).toBe(comando);
    }
  });
});

describe("limparArgumentos", () => {
  it("keeps only the label of request_secret and the tab of preview_fill_login", () => {
    expect(
      limparArgumentos("request_secret", { label: "Gmail", reason: "x", value: "hunter2" }),
    ).toBe('{"label":"Gmail"}');
    expect(
      limparArgumentos("mcp__t3-code__preview_fill_login", {
        tabId: "t1",
        username: "eu",
        password: "hunter2",
      }),
    ).toBe('{"tabId":"t1"}');
  });

  it("replaces typed text in preview_act with its length", () => {
    const texto = limparArgumentos("preview_act", {
      action: "type",
      text: "MinhaPass!",
      locator: "#p",
    });
    expect(texto).toContain("[texto: 10 caracteres]");
    expect(texto).not.toContain("MinhaPass");
  });

  it("cuts preview_evaluate and drops secret keys at any depth", () => {
    const longa = "x".repeat(200);
    expect(limparArgumentos("preview_evaluate", { expression: longa })).toBe(
      `{"expression":"${"x".repeat(80)}"}`,
    );
    const texto = limparArgumentos("joca_routines", {
      action: "credential",
      secretRef: "ref-1",
      nested: { appPassword: "hunter2", api_key: "k", maxTokens: 5 },
    });
    expect(texto).not.toContain("ref-1");
    expect(texto).not.toContain("hunter2");
    expect(texto).toContain("maxTokens");
  });

  it("scrubs secrets inside values and never exceeds 200 characters", () => {
    const texto = limparArgumentos("Bash", {
      command: `curl -H "Authorization: Bearer abc.def.ghi" ${"a".repeat(300)}`,
    });
    expect(texto).not.toContain("abc.def.ghi");
    expect(texto.length).toBeLessThanOrEqual(200);
  });
});
