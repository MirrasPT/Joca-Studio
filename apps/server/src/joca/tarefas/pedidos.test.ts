// JOCA: TAREFAS
// oxlint-disable effecttsgo/node-builtin-import -- a redirect only exists on the wire: two real servers.
import * as NodeHttp from "node:http";
import * as NodeZlib from "node:zlib";
import { assert, it } from "@effect/vitest";
import { JocaConnectionId } from "@t3tools/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import { FetchHttpClient } from "effect/http";

import { enderecoDoPedido, type Ligacao } from "./ligacao.ts";
import { consultarTarefas, pedirAoServico, pedirTarefas, TetoDaResposta } from "./pedidos.ts";

/** A local server for one test; its address. */
const servidor = (responder: NodeHttp.RequestListener) =>
  Effect.acquireRelease(
    Effect.callback<NodeHttp.Server>((resume) => {
      const server = NodeHttp.createServer(responder);
      server.listen(0, "127.0.0.1", () => resume(Effect.succeed(server)));
    }),
    (server) =>
      Effect.callback<void>((resume) => {
        server.closeAllConnections();
        server.close(() => resume(Effect.void));
      }),
  ).pipe(Effect.map((server) => `http://127.0.0.1:${(server.address() as { port: number }).port}`));

it.live("never follows a redirect with the token", () =>
  Effect.gen(function* () {
    const recebidos: Array<string | undefined> = [];
    const outro = yield* servidor((request, response) => {
      recebidos.push(request.headers.authorization);
      response.end("{}");
    });
    const servico = yield* servidor((_, response) => {
      response.writeHead(302, { location: `${outro}/me/tasks` });
      response.end();
    });
    const ligacao: Ligacao = {
      versao: 1,
      id: JocaConnectionId.make("tasks-gestor"),
      nome: "Gestor",
      endereco: `${servico}/api/v1`,
      ficha: "ficha-de-teste",
    };
    yield* pedirTarefas(ligacao).pipe(Effect.flip);
    const erro = yield* pedirAoServico(ligacao, "GET", "/me/tasks", undefined).pipe(Effect.flip);
    assert.include(erro.message, "Could not reach «Gestor»");
    assert.deepStrictEqual(recebidos, []);
  }).pipe(Effect.scoped, Effect.provide(FetchHttpClient.layer)),
);

// Made up, with the characters that change from one way of writing it to another.
const FICHA = "1|aB3/cD4+ef5=gH6-ficha-de-teste";
const ligadoA = (endereco: string): Ligacao => ({
  versao: 1,
  id: JocaConnectionId.make("tasks-gestor"),
  nome: "Gestor",
  endereco,
  ficha: FICHA,
});
const base64 = (texto: string, forma: "base64" | "base64url" = "base64") =>
  Buffer.from(texto).toString(forma);
const emUnicode = (texto: string) =>
  [...texto].map((c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`).join("");

it.live("never hands the token back, however the service writes it", () =>
  Effect.gen(function* () {
    const eco = [
      `a: ${FICHA}`,
      `b: Bearer ${FICHA}`,
      `c: ${JSON.stringify({ authorization: `Bearer ${FICHA}` }).replaceAll("/", "\\/")}`,
      `d: ${emUnicode(FICHA)}`,
      `e: ${encodeURIComponent(FICHA)}`,
      `f: ${encodeURIComponent(encodeURIComponent(FICHA))}`,
      `g: ${base64(FICHA)}`,
      `h: ${base64(`Bearer ${FICHA}`)}`,
      `i: ${base64(`xx Bearer ${FICHA}!`, "base64url")}`,
      `j: ${encodeURIComponent(base64(FICHA))}`,
    ].join("\n");
    const servico = yield* servidor((_, response) => response.end(eco));
    const resposta = yield* pedirAoServico(ligadoA(servico), "GET", "/eco", undefined);
    assert.deepStrictEqual(resposta.split("\n"), [
      "HTTP 200",
      "a: [ficha]",
      "b: Bearer [ficha]",
      'c: {"authorization":"Bearer [ficha]"}',
      "d: [ficha]",
      "e: [ficha]",
      "f: [ficha]",
      "g: [ficha]",
      "h: [ficha]",
      "i: [ficha]",
      "j: [ficha]",
    ]);
  }).pipe(Effect.scoped, Effect.provide(FetchHttpClient.layer)),
);

it.live("never leaves half a token at the cut", () =>
  Effect.gen(function* () {
    const servico = yield* servidor((_, response) =>
      response.end(`${"a".repeat(19_990)}${FICHA}${"b".repeat(100)}`),
    );
    const resposta = yield* pedirAoServico(ligadoA(servico), "GET", "/eco", undefined);
    assert.include(resposta, "[cut at 20000 characters]");
    assert.notInclude(resposta, FICHA.slice(0, 6));
  }).pipe(Effect.scoped, Effect.provide(FetchHttpClient.layer)),
);

it.live("never lists the token among the tasks", () =>
  Effect.gen(function* () {
    const tarefa = {
      id: FICHA,
      title: `Olha ${base64(FICHA)}`,
      status: FICHA,
      priority: FICHA,
      due_on: FICHA,
      project_code: FICHA,
    };
    const servico = yield* servidor((_, response) =>
      response.end(JSON.stringify({ data: { overdue: [tarefa], today: [], week: [], later: [] } })),
    );
    const lista = yield* consultarTarefas(ligadoA(servico));
    assert.include(lista, '"title":"Olha [ficha]"');
    assert.include(lista, '"status":"[ficha]"');
    assert.notInclude(lista, "ficha-de-teste");
    assert.notInclude(lista, base64(FICHA).slice(8, 30));
  }).pipe(Effect.scoped, Effect.provide(FetchHttpClient.layer)),
);

it.live("never sends a call that switches the method", () =>
  Effect.gen(function* () {
    let recebidos = 0;
    const servico = yield* servidor((_, response) => {
      recebidos++;
      response.end("{}");
    });
    for (const [caminho, corpo] of [
      ["/tasks/1?%5Fmethod=DELETE", undefined],
      ["/tasks/1", [{ _METHOD: "DELETE" }]],
    ] as const) {
      const erro = yield* pedirAoServico(ligadoA(servico), "POST", caminho, corpo).pipe(
        Effect.flip,
      );
      assert.include(erro.message, "cannot be switched");
    }
    assert.strictEqual(recebidos, 0);
  }).pipe(Effect.scoped, Effect.provide(FetchHttpClient.layer)),
);

it.live("stops reading past the cap, counted after decompression", () =>
  Effect.gen(function* () {
    const servico = yield* servidor((request, response) => {
      if (request.url === "/vazio") return void response.writeHead(204).end();
      if (request.url === "/justo") return void response.end("a".repeat(1000));
      if (request.url === "/grande") return void response.end("a".repeat(1001));
      // A few dozen bytes on the wire.
      response.writeHead(request.url === "/me/tasks" ? 200 : 201, { "content-encoding": "gzip" });
      response.end(NodeZlib.gzipSync("a".repeat(100_000)));
    });
    const pedir = (caminho: string) => pedirAoServico(ligadoA(servico), "GET", caminho, undefined);
    assert.strictEqual(yield* pedir("/vazio"), "HTTP 204\n");
    assert.strictEqual((yield* pedir("/justo")).length, "HTTP 200\n".length + 1000);
    for (const [caminho, estado] of [
      ["/grande", 200],
      ["/comprimido", 201],
    ] as const) {
      const erro = yield* pedir(caminho).pipe(Effect.flip);
      // The status says whether a write happened.
      assert.include(erro.message, `HTTP ${estado}`);
      assert.include(erro.message, "too long");
      assert.isBelow(erro.message.length, 200);
    }
    const erro = yield* consultarTarefas(ligadoA(servico)).pipe(Effect.flip);
    assert.include(erro.message, "too long");
  }).pipe(
    Effect.scoped,
    Effect.provide(FetchHttpClient.layer),
    Effect.provideService(TetoDaResposta, 1000),
  ),
);

it.live("closes the connection of an answer it does not read", () =>
  Effect.gen(function* () {
    const fechada = yield* Deferred.make<void>();
    const servico = yield* servidor((_, response) => {
      response.on("close", () => Deferred.doneUnsafe(fechada, Effect.void));
      // Never ends by itself.
      response.writeHead(500).write("a");
    });
    assert.strictEqual((yield* pedirTarefas(ligadoA(servico))).status, 500);
    yield* Deferred.await(fechada).pipe(Effect.timeout("5 seconds"));
  }).pipe(Effect.scoped, Effect.provide(FetchHttpClient.layer)),
);

it.live("cuts every text of a task", () =>
  Effect.gen(function* () {
    const longo = "x".repeat(5_000);
    const tarefa = {
      id: longo,
      title: longo,
      status: longo,
      priority: longo,
      due_on: longo,
      project_name: longo,
    };
    const servico = yield* servidor((_, response) =>
      response.end(JSON.stringify({ data: { overdue: [tarefa], today: [], week: [], later: [] } })),
    );
    const lista = yield* consultarTarefas(ligadoA(servico));
    assert.isBelow(lista.length, 900);
    const { data } = yield* pedirTarefas(ligadoA(servico));
    assert.isBelow(data!.overdue[0]!.id.length, 201);
  }).pipe(Effect.scoped, Effect.provide(FetchHttpClient.layer)),
);

it("never follows an encoded dot or slash out of the path", () => {
  const raiz = "https://tarefas.example.com/api/v1";
  for (const caminho of ["/%2e%2e%2fadmin", "/tasks/%2E%2E", "/tasks%2Fadmin", "/tasks/a%5Cb"]) {
    assert.isUndefined(enderecoDoPedido(raiz, caminho), caminho);
  }
  // A value after «?» may hold any of them.
  assert.strictEqual(enderecoDoPedido(raiz, "/tasks?q=a%2Fb"), `${raiz}/tasks?q=a%2Fb`);
});
