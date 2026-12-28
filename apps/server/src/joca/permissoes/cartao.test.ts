import { assert, it } from "@effect/vitest";

import { dizerBrowser, naLingua } from "./cartao.ts";

it("says the app's own sentences in English and leaves names and commands alone", () => {
  for (const [texto, esperado] of [
    [
      "Pedido por um programa em segundo plano, não pelo chat, na pasta «/x». O «sim» serve para a próxima tentativa dele.",
      "Asked by a program in the background, not by the chat, in the folder «/x». Your yes is for its next attempt.",
    ],
    [
      "Enviar para o branch principal «main» de «dono/nome» (versão 9a986ed)",
      "Push to the main branch «main» of «dono/nome» (version 9a986ed)",
    ],
    [
      "Enviar para o branch principal «main» de «dono/nome» (git commit -m 'Apagar «x» no GitHub')",
      "Push to the main branch «main» of «dono/nome» (git commit -m 'Apagar «x» no GitHub')",
    ],
    [
      "Apagar «Juntar um pull request» no GitHub em «dono/nome»",
      "Delete «Juntar um pull request» on GitHub in «dono/nome»",
    ],
    [
      "Entrar em exemplo.pt com a conta «rui», com a palavra-passe guardada.",
      "Sign in to exemplo.pt with the account «rui», with the saved password.",
    ],
    [
      "carregar duas vezes em «Enviar» em https://exemplo.pt/",
      "Press twice «Enviar» in https://exemplo.pt/",
    ],
    [
      "Enviar para o branch principal «main» (a versão que sair dos testes) (printf 'Publicar «x»' && git push)",
      "Push to the main branch «main» (the version that comes out of the tests) (printf 'Publicar «x»' && git push)",
    ],
    ["Bash: echo Abrir o browser", "Bash: echo Abrir o browser"],
  ] as const) {
    assert.equal(naLingua(texto, "en"), esperado);
    assert.equal(naLingua(texto, "pt"), texto);
  }
});

it("says a browser step in words, without the tool's name, the typed text or the query", () => {
  const visto = {
    nomesPorRef: new Map([["e1", "Entrar"]]),
    pagina: { url: "https://exemplo.pt/conta?token=abc", titulo: "" },
  };
  const diz = (ferramenta: string, argumentos: unknown) =>
    dizerBrowser(ferramenta, argumentos, visto);
  assert.equal(
    diz("preview_act", { action: "click", locator: "aria-ref=e1" }),
    "Carregar em «Entrar» em https://exemplo.pt/conta",
  );
  assert.equal(
    diz("preview_act", { action: "type", locator: "#nome", text: "segredo" }),
    "Escrever 7 caracteres em «#nome» em https://exemplo.pt/conta",
  );
  assert.equal(
    diz("preview_open", { url: "https://exemplo.pt/?k=1" }),
    "Abrir https://exemplo.pt/",
  );
  assert.equal(diz("computer_act", {}), null);
});
