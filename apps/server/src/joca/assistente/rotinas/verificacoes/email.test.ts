import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import { ProjectId, ScheduledTaskId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import * as ServerSecretStore from "../../../../auth/ServerSecretStore.ts";
import { JOCA_SECRET_NAMES } from "../tipos.ts";
import { type EstadoDoEmail, filtrarEmails, juntarPrecisam, verificarEmail } from "./email.ts";
import { type AbrirCanalImap, ErroImap, TransporteImap } from "./imap.ts";
import type { ContextoDaVerificacao, EmailLido } from "./index.ts";

const agora = DateTime.toDateUtc(DateTime.makeUnsafe("2026-11-30T10:00:00.000Z"));
const ctx: ContextoDaVerificacao = {
  rotina: { id: ScheduledTaskId.make("rotina-email"), nome: "Email importante" },
  agora,
  fuso: "Europe/Lisbon",
  jocaProjectId: ProjectId.make("joca"),
  manha: null,
};
const credencial = JSON.stringify({
  user: "dono@gmail.com",
  appPassword: "abcdefghijklmnop",
  host: "imap.gmail.com",
});

const mensagem = (uid: number, de: string, assunto: string) => {
  const cabecalho = `From: ${de}\r\nSubject: ${assunto}\r\n\r\n`;
  return `* ${uid} FETCH (UID ${uid} BODY[HEADER.FIELDS (FROM SUBJECT DATE)] {${Buffer.byteLength(cabecalho)}}\r\n${cabecalho} BODY[TEXT]<0> {2}\r\nok)\r\n`;
};

const servidor =
  (uidValidity: number, comandos: string[]): AbrirCanalImap =>
  () =>
    Effect.sync(() => {
      const fila: Uint8Array[] = [Buffer.from("* OK ready\r\n")];
      const responder = (tag: string, comando: string) => {
        if (comando.startsWith("EXAMINE")) {
          return `* OK [UIDVALIDITY ${uidValidity}] ok\r\n* OK [UIDNEXT 13] ok\r\n${tag} OK\r\n`;
        }
        if (comando.startsWith("UID SEARCH")) return `* SEARCH 11 12\r\n${tag} OK\r\n`;
        if (comando.startsWith("UID FETCH")) {
          return `${mensagem(11, "Banco <avisos@banco.pt>", "Pagamento em atraso")}${mensagem(12, "Loja <promo@loja.pt>", "Promoções")}${tag} OK\r\n`;
        }
        return `${tag} OK\r\n`;
      };
      return {
        enviar: (texto) =>
          Effect.sync(() => {
            const [tag = "", ...resto] = texto.trim().split(" ");
            comandos.push(resto.join(" "));
            fila.push(Buffer.from(responder(tag, resto.join(" "))));
          }),
        receber: Effect.suspend(() => {
          const proximo = fila.shift();
          return proximo === undefined
            ? Effect.fail(new ErroImap({ passo: "ler" }))
            : Effect.succeed(proximo);
        }),
      };
    });

const correr = (
  check: { kind: "email"; from?: string; subject?: string },
  estado: unknown,
  segredo: string | null,
  comandos: string[] = [],
  uidValidity = 7,
) =>
  verificarEmail(check, estado, ctx).pipe(
    Effect.provideService(TransporteImap, servidor(uidValidity, comandos)),
    Effect.provideService(ServerSecretStore.ServerSecretStore, {
      get: (nome: string) =>
        Effect.succeed(
          nome === JOCA_SECRET_NAMES.email && segredo !== null
            ? Option.some(new TextEncoder().encode(segredo))
            : Option.none(),
        ),
    } as unknown as ServerSecretStore.ServerSecretStore["Service"]),
  );

const anterior: EstadoDoEmail = { uidValidity: 7, ultimoUid: 10, precisam: [] };

describe("verificarEmail", () => {
  it.effect("without the credential is blocked and does not fire", () =>
    Effect.gen(function* () {
      const comandos: string[] = [];
      const resultado = yield* correr({ kind: "email" }, null, null, comandos);
      assert.deepStrictEqual(resultado, { fire: false, bloqueio: "missing-credential" });
      assert.strictEqual(comandos.length, 0);
    }),
  );

  it.effect("the first run only fixes where the inbox ends", () =>
    Effect.gen(function* () {
      const comandos: string[] = [];
      const resultado = yield* correr({ kind: "email" }, null, credencial, comandos);
      assert.isFalse(resultado.fire);
      assert.deepStrictEqual(resultado.state, { uidValidity: 7, ultimoUid: 12, precisam: [] });
      assert.isFalse(comandos.some((c) => c.startsWith("UID FETCH")));
    }),
  );

  it.effect("fires with the new emails that pass the filters", () =>
    Effect.gen(function* () {
      const todos = yield* correr({ kind: "email" }, anterior, credencial);
      assert.isTrue(todos.fire);
      assert.strictEqual(todos.emails?.length, 2);
      const banco = yield* correr({ kind: "email", from: "BANCO.pt" }, anterior, credencial);
      assert.deepStrictEqual(
        banco.emails?.map((e) => e.assunto),
        ["Pagamento em atraso"],
      );
      assert.include(banco.message, "Pagamento em atraso");
      assert.deepStrictEqual((banco.state as EstadoDoEmail).ultimoUid, 12);
      const nada = yield* correr({ kind: "email", subject: "reunião" }, anterior, credencial);
      assert.isFalse(nada.fire);
    }),
  );

  it.effect("a new UIDVALIDITY starts over without firing", () =>
    Effect.gen(function* () {
      const resultado = yield* correr({ kind: "email" }, anterior, credencial, [], 8);
      assert.isFalse(resultado.fire);
      assert.strictEqual((resultado.state as EstadoDoEmail).uidValidity, 8);
    }),
  );
});

describe("email helpers", () => {
  const email = (assunto: string): EmailLido => ({
    uid: 1,
    de: "Ana <ana@x.pt>",
    assunto,
    em: "",
    trecho: "",
  });

  it("filters by sender and subject, ignoring case", () => {
    assert.strictEqual(
      filtrarEmails([email("Fatura")], { kind: "email", subject: "fatura" }).length,
      1,
    );
    assert.strictEqual(filtrarEmails([email("Fatura")], { kind: "email", from: "rui" }).length, 0);
  });

  it("keeps emails that need the owner for a day, at most 20", () => {
    const velho = { de: "x", assunto: "velho", em: "2026-11-28T10:00:00.000Z" };
    const juntos = juntarPrecisam([velho], [email("novo")], agora);
    assert.deepStrictEqual(
      juntos.map((e) => e.assunto),
      ["novo"],
    );
    const muitos = juntarPrecisam(
      [],
      Array.from({ length: 25 }, (_, i) => email(`e${i}`)),
      agora,
    );
    assert.strictEqual(muitos.length, 20);
  });
});
