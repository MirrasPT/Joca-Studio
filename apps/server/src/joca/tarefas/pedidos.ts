// JOCA: TAREFAS — the calls to the connected service: the owner's open tasks (`GET /me/tasks`) and any
// other path under its address. The token goes in the Authorization header and never follows a
// redirect, so it cannot reach another site; what comes back is read up to a cap and without it.
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import {
  FetchHttpClient,
  HttpClient,
  HttpClientRequest,
  type HttpClientResponse,
} from "effect/http";

import { semFicha } from "./ficha.ts";
import { enderecoDoPedido, type Ligacao } from "./ligacao.ts";
import { lembrarResposta, lembrarTarefas, trocaDeMetodo } from "./pedido.ts";

const Tarefa = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  status: Schema.optional(Schema.NullOr(Schema.String)),
  priority: Schema.optional(Schema.NullOr(Schema.Union([Schema.String, Schema.Number]))),
  due_on: Schema.optional(Schema.NullOr(Schema.String)),
  project_code: Schema.optional(Schema.NullOr(Schema.String)),
  project_name: Schema.optional(Schema.NullOr(Schema.String)),
});
export const GRUPOS = ["overdue", "today", "week", "later"] as const;
const Tarefas = Schema.Struct({
  data: Schema.Struct({
    overdue: Schema.Array(Tarefa),
    today: Schema.Array(Tarefa),
    week: Schema.Array(Tarefa),
    later: Schema.Array(Tarefa),
  }),
});
const descodificarTarefas = Schema.decodeEffect(Schema.fromJsonString(Tarefas));
const descodificarJson = Schema.decodeOption(Schema.fromJsonString(Schema.Unknown));

const falha = (message: string) => new Error(message);
const codificarJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
const PEDIR_FICHA = "call save_tasks_credential for a new token";

const semRedirecionar = Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" });

/** The most of a response that is read, counted after it is decompressed. */
export const TetoDaResposta = Context.Reference<number>("t3/joca/tarefas/TetoDaResposta", {
  defaultValue: () => 2_000_000,
});

/** The body without the token, or undefined when it is longer than the cap. */
const lerCorpo = Effect.fnUntraced(function* (
  resposta: HttpClientResponse.HttpClientResponse,
  ficha: string,
) {
  const teto = yield* TetoDaResposta;
  let lidos = 0;
  const partes = yield* resposta.stream.pipe(
    Stream.takeUntil((parte) => {
      lidos += parte.length;
      return lidos > teto;
    }),
    Stream.runCollect,
    // A response with no body at all, as a deletion's may be.
    Effect.catchIf(
      (erro) => erro.reason._tag === "EmptyBodyError",
      () => Effect.succeed([] as Array<Uint8Array>),
    ),
  );
  // Before any cut or parsing, either of which could leave half of the token.
  return lidos > teto
    ? undefined
    : semFicha(new TextDecoder().decode(Buffer.concat(partes)), ficha);
});

/** A text field, cut; a number or nothing stays as it is. */
const cortar = <A>(valor: A, maximo: number): A =>
  typeof valor === "string" ? (valor.slice(0, maximo) as A) : valor;

const cortarTarefa = (tarefa: typeof Tarefa.Type): typeof Tarefa.Type => ({
  id: cortar(tarefa.id, 200),
  title: cortar(tarefa.title, 300),
  status: cortar(tarefa.status, 60),
  priority: cortar(tarefa.priority, 60),
  due_on: cortar(tarefa.due_on, 40),
  project_code: cortar(tarefa.project_code, 60),
  project_name: cortar(tarefa.project_name, 120),
});

/** The owner's open tasks; `data` is absent when the service did not answer 200 or said too much. */
export const pedirTarefas = Effect.fn("JocaTarefas.pedirTarefas")(
  function* (ligacao: Ligacao) {
    // An answer that is not read is closed here, not whenever memory is next cleaned.
    const http = HttpClient.withScope(yield* HttpClient.HttpClient);
    const resposta = yield* HttpClientRequest.get(`${ligacao.endereco}/me/tasks`).pipe(
      HttpClientRequest.bearerToken(ligacao.ficha),
      HttpClientRequest.acceptJson,
      http.execute,
    );
    const { status } = resposta;
    if (status !== 200) return { status, data: undefined, demais: false };
    const texto = yield* lerCorpo(resposta, ligacao.ficha);
    if (texto === undefined) return { status, data: undefined, demais: true };
    const { data } = yield* descodificarTarefas(texto);
    const cortadas = {
      overdue: data.overdue.map(cortarTarefa),
      today: data.today.map(cortarTarefa),
      week: data.week.map(cortarTarefa),
      later: data.later.map(cortarTarefa),
    };
    lembrarTarefas(ligacao.id, cortadas);
    return { status, demais: false, data: cortadas };
  },
  Effect.scoped,
  semRedirecionar,
  Effect.withTracerEnabled(false),
);

/** What `tasks_list` answers: up to 30 tasks of each group. */
export const consultarTarefas = Effect.fn("JocaTarefas.consultarTarefas")(function* (
  ligacao: Ligacao,
) {
  const { status, data, demais } = yield* pedirTarefas(ligacao).pipe(
    Effect.timeout("15 seconds"),
    Effect.mapError(() => falha(`Could not read the response of «${ligacao.nome}».`)),
  );
  if (demais) {
    return yield* Effect.fail(falha(`«${ligacao.nome}» sent a task list too long to read.`));
  }
  if (status === 401 || status === 403) {
    return yield* Effect.fail(falha(`«${ligacao.nome}» rejected the credential: ${PEDIR_FICHA}.`));
  }
  if (data === undefined) {
    return yield* Effect.fail(
      falha(`Could not read the tasks of «${ligacao.nome}» (HTTP ${status}).`),
    );
  }
  return yield* codificarJson(
    Object.fromEntries(
      GRUPOS.map((grupo) => [
        grupo,
        {
          total: data[grupo].length,
          tasks: data[grupo]
            .slice(0, 30)
            .map(({ title, status: estado, priority, due_on, project_code, project_name }) => ({
              title,
              status: estado,
              priority,
              due_on,
              project: project_code ?? project_name,
            })),
        },
      ]),
    ),
  ).pipe(Effect.mapError(() => falha("Could not encode the consultation.")));
});

export type MetodoDeTarefas = "GET" | "POST" | "PATCH" | "PUT" | "DELETE";

/** Any call under the service's address with the stored token; the token never reaches the agent. */
export const pedirAoServico = Effect.fn("JocaTarefas.pedirAoServico")(function* (
  ligacao: Ligacao,
  metodo: MetodoDeTarefas,
  caminho: string,
  corpo: unknown,
) {
  if (trocaDeMetodo(caminho, corpo)) {
    return yield* Effect.fail(
      falha(
        "The method cannot be switched in the address, the body or a header (`_method`, X-HTTP-Method-Override): call with the real one.",
      ),
    );
  }
  const endereco = enderecoDoPedido(ligacao.endereco, caminho);
  if (endereco === undefined) {
    return yield* Effect.fail(
      falha("Expected a path under the service's address, such as /tasks/{id}."),
    );
  }
  const http = yield* HttpClient.HttpClient;
  const base = HttpClientRequest.make(metodo)(endereco).pipe(
    HttpClientRequest.bearerToken(ligacao.ficha),
    HttpClientRequest.acceptJson,
  );
  const pedido =
    corpo === undefined
      ? base
      : HttpClientRequest.bodyText(
          base,
          yield* codificarJson(corpo).pipe(
            Effect.mapError(() => falha("Could not encode the body.")),
          ),
          "application/json",
        );
  const resposta = yield* http.execute(pedido).pipe(
    Effect.flatMap((res) =>
      lerCorpo(res, ligacao.ficha).pipe(Effect.map((texto) => ({ status: res.status, texto }))),
    ),
    semRedirecionar,
    Effect.withTracerEnabled(false),
    Effect.timeout("20 seconds"),
    Effect.mapError(() => falha(`Could not reach «${ligacao.nome}».`)),
  );
  if (resposta.status === 401) {
    return yield* Effect.fail(falha(`«${ligacao.nome}» rejected the credential: ${PEDIR_FICHA}.`));
  }
  if (resposta.texto === undefined) {
    return yield* Effect.fail(
      falha(
        `HTTP ${resposta.status}: the response of «${ligacao.nome}» was too long to read. Ask for less, such as one page.`,
      ),
    );
  }
  if (metodo === "GET") {
    lembrarResposta(ligacao.id, caminho, Option.getOrUndefined(descodificarJson(resposta.texto)));
  }
  const texto =
    resposta.texto.length > 20_000
      ? `${resposta.texto.slice(0, 20_000)}\n[cut at 20000 characters]`
      : resposta.texto;
  return `HTTP ${resposta.status}\n${texto}`;
});
