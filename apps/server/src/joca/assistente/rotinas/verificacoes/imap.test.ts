import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { lerCaixa } from "./email.ts";
import {
  type AbrirCanalImap,
  citar,
  decodificarPalavras,
  ErroImap,
  lerCabecalhos,
  lerFetch,
  lerRespostasImap,
  lerSearch,
  textoDe,
  TransporteImap,
} from "./imap.ts";

const PALAVRA_PASSE = 'abcd"efgh\\ijkl';

const servidorImap =
  (
    responder: (tag: string, comando: string) => string,
    enviados: string[],
    partir = false,
  ): AbrirCanalImap =>
  () =>
    Effect.sync(() => {
      const fila: Uint8Array[] = [Buffer.from("* OK IMAP4rev1 ready\r\n")];
      return {
        enviar: (texto) =>
          Effect.sync(() => {
            enviados.push(texto);
            const [tag = "", ...resto] = texto.replace(/\r\n$/, "").split(" ");
            const resposta = Buffer.from(responder(tag, resto.join(" ")));
            if (partir) {
              for (let i = 0; i < resposta.length; i += 7) fila.push(resposta.subarray(i, i + 7));
            } else fila.push(resposta);
          }),
        receber: Effect.suspend(() => {
          const proximo = fila.shift();
          return proximo === undefined
            ? Effect.fail(new ErroImap({ passo: "ler" }))
            : Effect.succeed(proximo);
        }),
      };
    });

const cabecalho =
  "From: =?UTF-8?B?Sm/Do28=?= <joao@exemplo.pt>\r\nSubject: =?utf-8?Q?Fatura_de_novembro?=\r\nDate: Mon, 30 Nov 2026 09:00:00 +0000\r\n\r\n";
const texto = "Olá, segue a fatura.";
const literal = (valor: string) => `{${Buffer.byteLength(valor)}}\r\n${valor}`;

const caixa = (tag: string, comando: string): string => {
  if (comando.startsWith("LOGIN")) return `${tag} OK LOGIN completed\r\n`;
  if (comando === "EXAMINE INBOX") {
    return `* 12 EXISTS\r\n* OK [UIDVALIDITY 7] UIDs valid\r\n* OK [UIDNEXT 11] next\r\n${tag} OK [READ-ONLY] EXAMINE completed\r\n`;
  }
  if (comando.startsWith("UID SEARCH")) return `* SEARCH 11 12\r\n${tag} OK SEARCH completed\r\n`;
  if (comando.startsWith("UID FETCH")) {
    return [11, 12]
      .map(
        (uid, i) =>
          `* ${i + 1} FETCH (UID ${uid} BODY[HEADER.FIELDS (FROM SUBJECT DATE)] ${literal(cabecalho)} BODY[TEXT]<0> ${literal(texto)})\r\n`,
      )
      .join("")
      .concat(`${tag} OK FETCH completed\r\n`);
  }
  if (comando === "LOGOUT") return `* BYE\r\n${tag} OK LOGOUT completed\r\n`;
  return `${tag} BAD unknown\r\n`;
};

describe("IMAP parser", () => {
  it("reads literals by byte count, across chunk boundaries", () => {
    const resposta = Buffer.from(
      `* 1 FETCH (UID 11 BODY[TEXT]<0> ${literal(texto)})\r\nA1 OK done\r\n`,
    );
    const metade = lerRespostasImap(resposta.subarray(0, 30));
    assert.strictEqual(metade.respostas.length, 0);
    const tudo = lerRespostasImap(Buffer.concat([metade.resto, resposta.subarray(30)]));
    assert.deepStrictEqual(
      tudo.respostas.map((r) => r.tag),
      ["*", "A1"],
    );
    assert.strictEqual(tudo.resto.length, 0);
    assert.deepStrictEqual(lerFetch(tudo.respostas), [{ uid: 11, cabecalho: "", texto }]);
  });

  it("reads SEARCH, headers and encoded words", () => {
    const { respostas } = lerRespostasImap(Buffer.from("* SEARCH 4 9 12\r\nA2 OK\r\n"));
    assert.deepStrictEqual(lerSearch(respostas), [4, 9, 12]);
    assert.strictEqual(textoDe(respostas[1]!), "A2 OK");
    const campos = lerCabecalhos(cabecalho);
    assert.strictEqual(campos.from, "João <joao@exemplo.pt>");
    assert.strictEqual(campos.subject, "Fatura de novembro");
    assert.strictEqual(decodificarPalavras("=?iso-8859-1?Q?Ol=E1?= mundo"), "Olá mundo");
  });

  it("escapes quotes and backslashes and refuses line breaks", () => {
    assert.strictEqual(citar(PALAVRA_PASSE), '"abcd\\"efgh\\\\ijkl"');
    assert.isNull(citar("a\r\nA9 DELETE INBOX"));
  });
});

describe("IMAP session", () => {
  const credencial = { user: "dono@gmail.com", appPassword: PALAVRA_PASSE, host: "imap.gmail.com" };

  it.effect("opens the inbox read-only with EXAMINE, never SELECT or STORE", () =>
    Effect.gen(function* () {
      const enviados: string[] = [];
      const lido = yield* lerCaixa(credencial, { uidValidity: 7, ultimoUid: 10 }).pipe(
        Effect.scoped,
        Effect.provideService(TransporteImap, servidorImap(caixa, enviados, true)),
      );
      assert.deepStrictEqual(
        lido.emails.map((e) => [e.uid, e.assunto]),
        [
          [11, "Fatura de novembro"],
          [12, "Fatura de novembro"],
        ],
      );
      assert.strictEqual(lido.ultimoUid, 12);
      const comandos = enviados.map((linha) => linha.split(" ")[1]);
      assert.include(comandos, "EXAMINE");
      assert.notInclude(comandos, "SELECT");
      assert.isFalse(enviados.some((linha) => /\bSTORE\b/.test(linha)));
      assert.include(enviados.at(-2), "BODY.PEEK[TEXT]<0.1500>");
      assert.include(enviados[0], 'LOGIN "dono@gmail.com" "abcd\\"efgh\\\\ijkl"');
    }),
  );

  it.effect("a rejected LOGIN fails without the password in the error", () =>
    Effect.gen(function* () {
      const erro = yield* lerCaixa(credencial, null).pipe(
        Effect.scoped,
        Effect.flip,
        Effect.provideService(
          TransporteImap,
          servidorImap(
            (tag) => `${tag} NO [AUTHENTICATIONFAILED] Invalid credentials ${PALAVRA_PASSE}\r\n`,
            [],
          ),
        ),
      );
      assert.strictEqual(erro.message, "IMAP LOGIN failed");
      assert.notInclude(JSON.stringify(erro), "abcd");
    }),
  );
});
