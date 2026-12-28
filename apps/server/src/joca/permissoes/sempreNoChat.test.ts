/** «Always in this chat», over a real database, with both systems that ask the owner. */
import { assert, it } from "@effect/vitest";
import { JocaPermissionsSnapshot } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import { bash, comPlataforma, DEV, email, enviados, montar, normal } from "./testkit.ts";

it.effect("covers the same kind of action, in that folder and chat, and nothing else", () =>
  comPlataforma(
    Effect.gen(function* () {
      const { arrancar, chat, bot, pastaCom } = yield* montar;
      const { permissoes, tag, responder } = yield* arrancar;
      const { pasta, escrever } = yield* pastaCom({
        "a.mjs": "1",
        "b.mjs": "2",
        "c.sh": "ls",
        "apaga.mjs": `import { rmSync } from "node:fs";\nrmSync("${DEV}/velha", { recursive: true });`,
      });
      const outra = yield* pastaCom({ "a.mjs": "1" });
      const la = (command: string, threadId = chat) =>
        tag(bash(threadId, `cd ${pasta} && ${command}`));

      assert.equal(yield* la("node a.mjs"), "Pedir");
      const pedido = yield* responder(chat, "chat");
      assert.include(pedido.chatAlways, "Correr comandos e guiões em «.tmp-joca-");
      assert.isUndefined(pedido.everyTime);
      assert.include(enviados.at(-1), "sempre");

      for (const command of ["node a.mjs", "node b.mjs", "bash c.sh", "node a.mjs && node b.mjs"]) {
        assert.equal(yield* la(command), "Permitir", command);
      }
      yield* escrever("b.mjs", "3");
      assert.equal(yield* la("node b.mjs"), "Permitir", "changed, and still harmless");

      // Each call is read again, so what is always asked still asks inside what is allowed.
      yield* escrever(
        "b.mjs",
        `import { execSync } from "node:child_process";
execSync("npm publish");`,
      );
      for (const command of [
        `node a.mjs && rm -rf ${DEV}/velha`,
        `bash -c "rm -rf ${DEV}/velha"`,
        "node a.mjs && npm publish",
        "node a.mjs; vercel deploy --prod",
        "node apaga.mjs",
        "node b.mjs",
        "bash c.sh && node apaga.mjs",
      ]) {
        assert.equal(yield* la(command), "Pedir", command);
        const { requests } = yield* permissoes.ler();
        assert.isUndefined(requests.at(-1)?.chatAlways, command);
        assert.isTrue(requests.at(-1)?.everyTime, command);
        yield* responder(chat, "decline");
      }

      assert.equal(yield* tag(bash(chat, `cd ${outra.pasta} && node a.mjs`)), "Pedir");
      assert.equal(yield* la("node a.mjs", bot), "Pedir");
    }),
  ),
);

it.effect("a forged «always» on what is asked every time is refused, in both systems", () =>
  comPlataforma(
    Effect.gen(function* () {
      const { arrancar, chat } = yield* montar;
      const { permissoes, regras, avisos, tag, responder } = yield* arrancar;
      for (const command of [`rm -rf ${DEV}/velha`, "npm publish"]) {
        assert.equal(yield* tag(bash(chat, command)), "Pedir", command);
        const erro = yield* responder(chat, "chat").pipe(Effect.flip);
        assert.include(erro, { reason: "invalid" }, command);
        assert.equal(yield* tag(bash(chat, command)), "Pedir", command);
        yield* responder(chat, "decline");
      }

      const apagar = bash(normal, "gws gmail users messages trash --id 1");
      assert.equal((yield* regras.decidir(apagar))._tag, "Pedir");
      const aviso = (yield* avisos.todos).find(({ action }) => action?.type === "rule")!;
      assert.isTrue(aviso.everyTime);
      const { requestId } = aviso.action as { readonly requestId: string };
      const erro = yield* regras
        .decidirPedido({ requestId, decision: "approve", sempreNoChat: true })
        .pipe(Effect.flip);
      assert.include(erro, { reason: "invalid", detail: "Isto pede-se sempre." });
      assert.deepEqual((yield* permissoes.ler()).chats, []);
    }),
  ),
);

it.effect("what is allowed in one system is not asked about again in the other", () =>
  comPlataforma(
    Effect.gen(function* () {
      const { arrancar } = yield* montar;
      const { permissoes, regras, avisos } = yield* arrancar;
      const decidir = (to: string, assunto?: string) =>
        regras.decidir(email(normal, to, assunto)).pipe(Effect.map(({ _tag }) => _tag));
      const abertos = avisos.todos.pipe(
        Effect.map((todos) => todos.filter(({ status }) => status === "open")),
      );

      assert.equal(yield* decidir("rui@exemplo.pt"), "Pedir");
      assert.equal(yield* decidir("rui@exemplo.pt", "Outra"), "Pedir");
      assert.equal(yield* decidir("ana@exemplo.pt"), "Pedir");
      const primeiro = (yield* abertos).find(({ chatAlways }) => chatAlways?.includes("rui"))!;
      assert.equal(primeiro.chatAlways, "Enviar mensagens a rui@exemplo.pt");
      const { requestId } = primeiro.action as { readonly requestId: string };
      yield* regras.decidirPedido({ requestId, decision: "approve", sempreNoChat: true });

      // The other request it covers is answered too; the one to somebody else still waits.
      assert.deepEqual(
        (yield* abertos).flatMap(({ id, chatAlways }) => (id === primeiro.id ? [] : [chatAlways])),
        ["Enviar mensagens a ana@exemplo.pt"],
      );
      assert.equal(yield* decidir("rui@exemplo.pt", "Terceira"), "Permitir");
      assert.equal(yield* decidir("ana@exemplo.pt", "Terceira"), "Pedir");

      // Kept once, for both: seen and taken back in the one place.
      const [dada, ...mais] = (yield* permissoes.ler()).chats!;
      assert.lengthOf(mais, 0);
      assert.include(dada, { threadId: normal, phrase: "Enviar mensagens a rui@exemplo.pt" });
      const noChat = yield* permissoes.noChatDaChamada(email(normal, "rui@exemplo.pt"));
      assert.isTrue(yield* permissoes.cobreNoChat(normal, noChat));
      yield* permissoes.retirarNoChat(dada!.id);
      assert.equal(yield* decidir("rui@exemplo.pt", "Terceira"), "Pedir");
    }),
  ),
);

it.effect("answers the other open requests of the chat that it covers, and only those", () =>
  comPlataforma(
    Effect.gen(function* () {
      const { arrancar, chat, bot, pastaCom } = yield* montar;
      const { permissoes, avisos, tag, responder } = yield* arrancar;
      const { pasta } = yield* pastaCom({ "a.mjs": "1", "b.mjs": "2" });
      const la = (command: string, threadId = chat) =>
        tag(bash(threadId, `cd ${pasta} && ${command}`));
      yield* la(`rm -rf ${DEV}/velha`);
      yield* la("node b.mjs", bot);
      yield* la("node b.mjs");
      yield* TestClock.adjust(1000);
      yield* la("node a.mjs");
      assert.lengthOf((yield* permissoes.ler()).requests, 4);

      yield* responder(chat, "chat");

      const { requests } = yield* permissoes.ler();
      assert.sameDeepMembers(
        requests.map(({ threadId, capability }) => [threadId, capability]),
        [
          [chat, "delete"],
          [bot, "access"],
        ],
      );
      assert.lengthOf(
        (yield* avisos.todos).filter(({ status }) => status === "open"),
        2,
      );
    }),
  ),
);

it.effect("survives a restart, and ends when taken back or when the chat is deleted", () =>
  comPlataforma(
    Effect.gen(function* () {
      const { base, arrancar, chat, pastaCom } = yield* montar;
      const { pasta } = yield* pastaCom({ "a.mjs": "1" });
      const chamada = bash(chat, `cd ${pasta} && node a.mjs`);
      const antes = yield* arrancar;
      yield* antes.tag(chamada);
      yield* antes.responder(chat, "chat");

      const { permissoes, tag, responder } = yield* arrancar;
      assert.equal(yield* tag(chamada), "Permitir");
      const [dada] = (yield* permissoes.ler()).chats!;
      assert.include(dada, { threadId: chat, threadEnvironmentId: null });
      assert.deepEqual(yield* permissoes.retirarNoChat(dada!.id), []);
      assert.deepEqual(yield* permissoes.retirarNoChat(dada!.id), []);
      assert.equal(yield* tag(chamada), "Pedir");

      yield* responder(chat, "chat");
      assert.equal(yield* tag(chamada), "Permitir");
      const sql = Context.get(base, SqlClient.SqlClient);
      yield* sql`
        UPDATE orchestration_v2_projection_threads SET deleted_at = '2026-12-20'
        WHERE thread_id = ${chat}
      `;
      assert.deepEqual((yield* permissoes.ler()).chats, []);
      yield* permissoes.varrer;
      assert.lengthOf(yield* sql`SELECT 1 FROM joca_chat_permissions`, 0);
    }),
  ),
);

it.effect("requests of before it open as they were, with only «once»", () =>
  comPlataforma(
    Effect.gen(function* () {
      const { base, arrancar, chat, pastaCom } = yield* montar;
      const { permissoes, tag, responder } = yield* arrancar;
      const { pasta } = yield* pastaCom({ "a.mjs": "1" });
      const chamada = bash(chat, `cd ${pasta} && node a.mjs`);
      yield* tag(chamada);
      const sql = Context.get(base, SqlClient.SqlClient);
      yield* sql`UPDATE assistant_permission_requests SET chat_always_json = NULL`;

      const [pedido] = (yield* permissoes.ler()).requests;
      assert.isUndefined(pedido!.chatAlways);
      assert.isUndefined(pedido!.everyTime);
      const erro = yield* responder(chat, "chat").pipe(Effect.flip);
      assert.include(erro, { reason: "invalid" });
      yield* responder(chat, "once");
      assert.equal(yield* tag(chamada), "Permitir");
      assert.equal(yield* tag(chamada), "Pedir");
    }),
  ),
);

const lerSnapshot = Schema.decodeUnknownSync(JocaPermissionsSnapshot);
it("a snapshot from a server of before it is read as it was", () => {
  const antigo = { permissions: [], requests: [] };
  assert.deepEqual(lerSnapshot(antigo), antigo);
});
