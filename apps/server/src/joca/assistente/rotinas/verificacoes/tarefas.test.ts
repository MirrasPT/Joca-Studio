import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { HttpClient, HttpClientResponse } from "effect/http";

import * as ServerSecretStore from "../../../../auth/ServerSecretStore.ts";
import { TetoDaResposta } from "../../../tarefas/pedidos.ts";
import { compararTarefas, type TarefaDoServico, verificarTarefas } from "./tarefas.ts";

const check = { kind: "tasks" as const };

// The one saved connection, made up.
const ligacao = (ficha: string) =>
  [
    '{"versao":1,"id":"tasks-gestor","nome":"Gestor",',
    `"endereco":"https://tarefas.example.com/api/v1","ficha":"${ficha}"}`,
  ].join("");
const tarefa = (id: string, mudar: Partial<TarefaDoServico> = {}): TarefaDoServico => ({
  id,
  titulo: `Tarefa ${id}`,
  estado: "todo",
  prazo: "2026-12-05",
  projeto: "PROJETO-2026",
  grupo: "week",
  ...mudar,
});
const ids = (resultado: ReturnType<typeof compararTarefas>) =>
  (resultado.itens ?? []).map((item) => item.id);

describe("compararTarefas", () => {
  it("only remembers the tasks on the first run", () => {
    const primeira = compararTarefas(check, null, [tarefa("t1")]);
    assert.isFalse(primeira.fire);
    assert.lengthOf((primeira.state as { tarefas: string[] }).tarefas, 1);
  });

  it("does not fire when nothing changed", () => {
    const { state } = compararTarefas(check, null, [tarefa("t1")]);
    assert.isFalse(compararTarefas(check, state, [tarefa("t1")]).fire);
  });

  it("brings new tasks, status changes, overdue and due today, one item per task", () => {
    const { state } = compararTarefas(check, null, [
      tarefa("t1"),
      tarefa("t2"),
      tarefa("t3"),
      tarefa("t4"),
    ]);
    const depois = compararTarefas(check, state, [
      tarefa("t1"),
      tarefa("t2", { estado: "review" }),
      tarefa("t3", { grupo: "overdue" }),
      tarefa("t4", { grupo: "today" }),
      tarefa("t5"),
    ]);
    assert.isTrue(depois.fire);
    assert.deepStrictEqual(ids(depois), [
      "tasks:t2:review",
      "tasks:t3:atrasada:2026-12-05",
      "tasks:t4:hoje:2026-12-05",
      "tasks:t5",
    ]);
    assert.include(depois.message, "Tarefa nova: PROJETO-2026 · Tarefa t5 · 05/12");
    assert.include(depois.message, "Passou de «todo» para «review»");
  });

  it("leaves out what the owner switched off", () => {
    const { state } = compararTarefas(check, null, [tarefa("t1"), tarefa("t2")]);
    const desligado = {
      kind: "tasks" as const,
      newAssigned: false,
      statusChanges: false,
      dueToday: false,
    };
    const depois = compararTarefas(desligado, state, [
      tarefa("t1", { estado: "review", grupo: "today" }),
      tarefa("t2", { grupo: "overdue" }),
      tarefa("t3"),
      tarefa("t4", { grupo: "overdue", prazo: "2026-12-01" }),
    ]);
    assert.deepStrictEqual(ids(depois), [
      "tasks:t2:atrasada:2026-12-05",
      "tasks:t4:atrasada:2026-12-01",
    ]);
  });
});

describe("verificarTarefas", () => {
  const correr = (ficha: string | null, resposta: () => Response, estado: unknown = null) =>
    verificarTarefas(check, estado).pipe(
      Effect.provide(
        Layer.mergeAll(
          NodeServices.layer,
          Layer.succeed(
            HttpClient.HttpClient,
            HttpClient.make((request) =>
              Effect.succeed(HttpClientResponse.fromWeb(request, resposta())),
            ),
          ),
          Layer.succeed(ServerSecretStore.ServerSecretStore, {
            get: () =>
              Effect.succeed(
                ficha === null
                  ? Option.none()
                  : Option.some(new TextEncoder().encode(ligacao(ficha))),
              ),
          } as unknown as ServerSecretStore.ServerSecretStore["Service"]),
        ),
      ),
    );

  it.effect("reads the tasks and remembers them on the first run", () =>
    Effect.gen(function* () {
      const corpo = {
        data: {
          overdue: [],
          today: [{ id: "01abc", title: "Rever orçamento", status: "todo", due_on: "2026-12-03" }],
          week: [],
          later: [],
        },
      };
      const resultado = yield* correr("ficha-valida", () => Response.json(corpo));
      assert.isFalse(resultado.fire);
      assert.lengthOf((resultado.state as { tarefas: string[] }).tarefas, 1);
    }),
  );

  it.effect("says when the service rejects the credential", () =>
    Effect.gen(function* () {
      const erro = yield* correr("ficha-velha", () => new Response("", { status: 401 })).pipe(
        Effect.flip,
      );
      assert.include(erro.detalhe, "«Gestor» recusou a credencial");
    }),
  );

  it.effect("never keeps or says the token the service writes back", () =>
    Effect.gen(function* () {
      const ficha = "1|aB3/cD4+ficha-de-teste";
      const lista = (today: ReadonlyArray<unknown>) => () =>
        Response.json({ data: { overdue: [], today, week: [], later: [] } });
      const primeira = yield* correr(ficha, lista([]));
      const tarefa = { id: ficha, title: `Olha ${ficha}`, status: ficha, due_on: ficha };
      const depois = yield* correr(ficha, lista([tarefa]), primeira.state);
      assert.isTrue(depois.fire);
      // What is stored, what is brought and what is said.
      const tudo = [depois.message, ...(depois.itens ?? []).flatMap(Object.values)].join(" ");
      assert.include(tudo, "Olha [ficha]");
      assert.notInclude(tudo + String((depois.state as { tarefas: string[] }).tarefas), "aB3");

      // An answer of the wrong shape ends in an error that does not hold it either.
      const erro = yield* correr(ficha, () => Response.json({ data: { overdue: ficha } })).pipe(
        Effect.flip,
      );
      assert.notInclude(`${erro.detalhe} ${String(erro.cause)}`, "aB3");
    }),
  );

  it.effect("says when the service answers with too much", () =>
    Effect.gen(function* () {
      const erro = yield* correr("ficha-valida", () => new Response("a".repeat(2_000))).pipe(
        Effect.provideService(TetoDaResposta, 1000),
        Effect.flip,
      );
      assert.include(erro.detalhe, "«Gestor» respondeu com demasiado texto");
    }),
  );

  it.effect("asks for a connection when none is saved", () =>
    Effect.gen(function* () {
      const resultado = yield* correr(null, () => Response.json({}));
      assert.strictEqual(resultado.bloqueio, "missing-credential");
    }),
  );
});
