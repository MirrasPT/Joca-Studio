// Joca Studio — U3-c: grava as navegações do browser interno em `<stateDir>/joca-historico.sqlite`
// e expõe pesquisa, recentes e apagar por IPC. `startHistorico` corre no arranque (instalação dos
// handlers IPC) e aplica a retenção logo e depois uma vez por dia; `attachHistorico` liga um separador.
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Clock from "effect/Clock";
import type * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import type { SqlError } from "effect/sql/SqlError";
import type * as Electron from "electron";

import * as DesktopEnvironment from "../../app/DesktopEnvironment.ts";
import { makeIpcMethod } from "../../ipc/DesktopIpc.ts";
import * as Store from "./HistoricoStore.ts";
import {
  JOCA_HISTORICO_CLEAR_CHANNEL,
  JOCA_HISTORICO_RECENT_CHANNEL,
  JOCA_HISTORICO_REMOVE_CHANNEL,
  JOCA_HISTORICO_SEARCH_CHANNEL,
} from "./historicoChannel.ts";

const LIMITE_MAX = 500;

// minimo: estado de módulo (como `systemAudio.ts`); passa a serviço Effect se outra peça precisar dele.
let ativo:
  | {
      readonly context: Context.Context<SqlClient.SqlClient>;
      readonly runFork: (effect: Effect.Effect<void>) => unknown;
    }
  | undefined;

export class HistoricoIndisponivelError extends Schema.TaggedError<HistoricoIndisponivelError>()(
  "HistoricoIndisponivelError",
  {},
) {
  override get message(): string {
    return "O histórico do browser não arrancou nesta sessão (ver o log «joca.historico»).";
  }
}

export const startHistorico = Effect.fn("joca.historico.start")(
  function* () {
    const environment = yield* DesktopEnvironment.DesktopEnvironment;
    const filename = environment.path.join(environment.stateDir, "joca-historico.sqlite");
    const context = yield* Layer.build(NodeSqliteClient.layer({ filename }));
    yield* Store.migrate.pipe(Effect.provideContext(context));
    const retencao = Effect.gen(function* () {
      const removed = yield* Store.prune(yield* Clock.currentTimeMillis);
      yield* Effect.logInfo("joca.historico: retenção aplicada", {
        removed,
        dias: Store.RETENCAO_DIAS,
      });
    }).pipe(
      Effect.provideContext(context),
      Effect.catchCause((cause) => Effect.logWarning("joca.historico: retenção falhou", cause)),
    );
    yield* retencao.pipe(
      Effect.repeat({ schedule: Schedule.spaced(Duration.days(1)) }),
      Effect.forkScoped,
    );
    ativo = { context, runFork: Effect.runForkWith(yield* Effect.context<never>()) };
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        ativo = undefined;
      }),
    );
  },
  Effect.catchCause((cause) =>
    Effect.logWarning("joca.historico: não arrancou; as navegações não ficam gravadas", cause),
  ),
);

/** Liga as navegações do frame principal de um separador; devolve a função que as desliga. */
export function attachHistorico(wc: Electron.WebContents): () => void {
  // Sem `ativo` (antes do arranque, ou nos testes do Manager) não há onde gravar.
  const gravar = (operacao: Effect.Effect<void, SqlError, SqlClient.SqlClient>) => {
    const atual = ativo;
    if (atual === undefined || wc.isDestroyed() || !wc.session.isPersistent()) return;
    atual.runFork(
      operacao.pipe(
        Effect.provideContext(atual.context),
        Effect.catchCause((cause) => Effect.logWarning("joca.historico: gravação falhou", cause)),
      ),
    );
  };
  const visita = (url: string, title: string) =>
    gravar(Effect.flatMap(Clock.currentTimeMillis, (at) => Store.recordVisit({ url, title, at })));
  const navegou = (_event: Electron.Event, url: string) => visita(url, "");
  const navegouNaPagina = (_event: Electron.Event, url: string, isMainFrame: boolean) => {
    if (isMainFrame) visita(url, wc.getTitle());
  };
  const titulo = (_event: Electron.Event, title: string) =>
    gravar(Store.updateTitle(wc.getURL(), title));
  wc.on("did-navigate", navegou);
  wc.on("did-navigate-in-page", navegouNaPagina);
  wc.on("page-title-updated", titulo);
  return () => {
    wc.off("did-navigate", navegou);
    wc.off("did-navigate-in-page", navegouNaPagina);
    wc.off("page-title-updated", titulo);
  };
}

const comHistorico = <A, E>(effect: Effect.Effect<A, E, SqlClient.SqlClient>) =>
  ativo === undefined
    ? Effect.fail(new HistoricoIndisponivelError())
    : effect.pipe(Effect.provideContext(ativo.context));

/** Grava o histórico lido de outro browser (assistente «Import from»); devolve quantas páginas entraram. */
export const saveImportedHistory = (entries: ReadonlyArray<Store.HistoricoEntrada>) =>
  Effect.suspend((): Effect.Effect<number, SqlError | HistoricoIndisponivelError> =>
    comHistorico(Store.mergeImported(entries)),
  );

const limitar = (limit: number) => Math.min(Math.max(limit, 1), LIMITE_MAX);

const Entradas = Schema.Array(
  Schema.Struct({
    url: Schema.String,
    title: Schema.String,
    lastVisitAt: Schema.Number,
    visitCount: Schema.Number,
  }),
);

export const searchHistorico = makeIpcMethod({
  channel: JOCA_HISTORICO_SEARCH_CHANNEL,
  payload: Schema.Struct({ text: Schema.String, limit: Schema.Int }),
  result: Entradas,
  handler: Effect.fn("joca.historico.ipc.search")(function* ({ text, limit }) {
    return yield* comHistorico(Store.search(text, limitar(limit)));
  }),
});

export const listRecentHistorico = makeIpcMethod({
  channel: JOCA_HISTORICO_RECENT_CHANNEL,
  payload: Schema.Int,
  result: Entradas,
  handler: Effect.fn("joca.historico.ipc.recent")(function* (limit) {
    return yield* comHistorico(Store.recent(limitar(limit)));
  }),
});

export const removeHistoricoEntry = makeIpcMethod({
  channel: JOCA_HISTORICO_REMOVE_CHANNEL,
  payload: Schema.String,
  result: Schema.Void,
  handler: Effect.fn("joca.historico.ipc.remove")(function* (url) {
    yield* comHistorico(Store.removeEntry(url));
  }),
});

export const clearHistorico = makeIpcMethod({
  channel: JOCA_HISTORICO_CLEAR_CHANNEL,
  payload: Schema.Void,
  result: Schema.Void,
  handler: Effect.fn("joca.historico.ipc.clear")(function* () {
    yield* comHistorico(Store.clearAll);
  }),
});
