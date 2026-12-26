// JOCA: TAREFAS — verificação «tasks»: as tarefas abertas do dono no serviço que ligou (a mesma ligação
// de `tasks_list`). Compara com a corrida anterior; a primeira só memoriza.
// oxlint-disable-next-line effecttsgo/node-builtin-import -- sha256 síncrono numa função pura.
import * as NodeCrypto from "node:crypto";

import type { JocaRoutineCheck } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { lerLigacao } from "../../../tarefas/ligacao.ts";
import { GRUPOS, pedirTarefas } from "../../../tarefas/pedidos.ts";
import { ErroDaVerificacao, JOCA_MENSAGEM_MAX } from "../regras.ts";
import type { ItemNovo } from "../tipos.ts";
import type { ResultadoDaVerificacao } from "./index.ts";

const TEMPO = "20 seconds";
// Keeps the state well under JOCA_ROUTINE_STATE_MAX_BYTES (about 30 bytes per task).
const TAREFAS_MAX = 400;

type CheckTarefas = Extract<JocaRoutineCheck, { kind: "tasks" }>;
type Grupo = (typeof GRUPOS)[number];
export interface TarefaDoServico {
  readonly id: string;
  readonly titulo: string;
  readonly estado: string;
  readonly prazo: string | null;
  readonly projeto: string | null;
  readonly grupo: Grupo;
}
interface EstadoDasTarefas {
  /** `<id hash>|<status>|<group initial>`, one per open task. */
  readonly tarefas: ReadonlyArray<string>;
}

const curto = (id: string) => NodeCrypto.createHash("sha256").update(id).digest("hex").slice(0, 12);

const lerEstado = (estado: unknown): Map<string, { estado: string; grupo: string }> | null => {
  if (
    typeof estado !== "object" ||
    estado === null ||
    !Array.isArray((estado as EstadoDasTarefas).tarefas)
  ) {
    return null;
  }
  const mapa = new Map<string, { estado: string; grupo: string }>();
  for (const linha of (estado as EstadoDasTarefas).tarefas) {
    if (typeof linha !== "string") continue;
    const [id = "", estadoDaTarefa = "", grupo = ""] = linha.split("|");
    mapa.set(id, { estado: estadoDaTarefa, grupo });
  }
  return mapa;
};

const dia = (prazo: string | null) =>
  prazo === null ? "" : ` · ${prazo.slice(8, 10)}/${prazo.slice(5, 7)}`;

/** One item per task that changed in a way the check watches; the first run only remembers. */
export function compararTarefas(
  check: CheckTarefas,
  estado: unknown,
  tarefas: ReadonlyArray<TarefaDoServico>,
): ResultadoDaVerificacao {
  const anterior = lerEstado(estado);
  const state: EstadoDasTarefas = {
    tarefas: tarefas
      .slice(0, TAREFAS_MAX)
      .map((t) => `${curto(t.id)}|${t.estado.replaceAll("|", "")}|${t.grupo[0]}`),
  };
  if (anterior === null) return { fire: false, state };
  const itens: Array<ItemNovo> = [];
  for (const t of tarefas) {
    const antes = anterior.get(curto(t.id));
    const linha = `${t.projeto === null ? "" : `${t.projeto} · `}${t.titulo}${dia(t.prazo)}`;
    const item = (sufixo: string, motivo: string) =>
      itens.push({
        id: `tasks:${t.id}${sufixo}`,
        assunto: t.titulo,
        resumo: `${motivo}: ${linha}`,
      });
    if (antes === undefined) {
      if (check.newAssigned !== false) item("", "Tarefa nova");
      else if (t.grupo === "overdue" && check.overdue !== false)
        item(`:atrasada:${t.prazo}`, "Passou do prazo");
      else if (t.grupo === "today" && check.dueToday !== false)
        item(`:hoje:${t.prazo}`, "Prazo hoje");
    } else if (check.statusChanges !== false && antes.estado !== t.estado.replaceAll("|", "")) {
      item(`:${t.estado}`, `Passou de «${antes.estado}» para «${t.estado}»`);
    } else if (t.grupo === "overdue" && antes.grupo !== "o" && check.overdue !== false) {
      item(`:atrasada:${t.prazo}`, "Passou do prazo");
    } else if (t.grupo === "today" && antes.grupo !== "t" && check.dueToday !== false) {
      item(`:hoje:${t.prazo}`, "Prazo hoje");
    }
  }
  if (itens.length === 0) return { fire: false, state };
  return {
    fire: true,
    state,
    message: itens
      .map((i) => i.resumo)
      .join("\n")
      .slice(0, JOCA_MENSAGEM_MAX),
    itens,
  };
}

const eErroDaVerificacao = Schema.is(ErroDaVerificacao);

export const verificarTarefas = Effect.fn("verificarTarefas")(function* (
  check: CheckTarefas,
  estado: unknown,
) {
  const ligacao = Option.getOrUndefined(
    yield* lerLigacao.pipe(
      Effect.mapError(
        (cause) =>
          new ErroDaVerificacao({
            detalhe: "não foi possível ler a ligação ao serviço de tarefas",
            cause,
          }),
      ),
    ),
  );
  if (ligacao === undefined) {
    return { fire: false, bloqueio: "missing-credential" } satisfies ResultadoDaVerificacao;
  }
  const { status, data, demais } = yield* pedirTarefas(ligacao).pipe(
    Effect.timeoutOrElse({
      duration: TEMPO,
      orElse: () =>
        Effect.fail(new ErroDaVerificacao({ detalhe: `«${ligacao.nome}» não respondeu a tempo` })),
    }),
    Effect.mapError((cause) =>
      eErroDaVerificacao(cause)
        ? cause
        : new ErroDaVerificacao({ detalhe: `não foi possível ler «${ligacao.nome}»`, cause }),
    ),
  );
  if (status === 401 || status === 403) {
    return yield* new ErroDaVerificacao({
      detalhe: `«${ligacao.nome}» recusou a credencial; é preciso uma ficha nova`,
    });
  }
  if (demais) {
    return yield* new ErroDaVerificacao({
      detalhe: `«${ligacao.nome}» respondeu com demasiado texto`,
    });
  }
  if (data === undefined) {
    return yield* new ErroDaVerificacao({ detalhe: `«${ligacao.nome}» respondeu ${status}` });
  }
  const tarefas = GRUPOS.flatMap((grupo) =>
    data[grupo].map((t): TarefaDoServico => ({
      id: t.id,
      titulo: t.title,
      estado: t.status ?? "",
      prazo: t.due_on ?? null,
      projeto: t.project_code ?? t.project_name ?? null,
      grupo,
    })),
  );
  return compararTarefas(check, estado, tarefas);
});
