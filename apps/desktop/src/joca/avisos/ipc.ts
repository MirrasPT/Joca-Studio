import { JocaCloseState, JocaNoticeToast } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import * as ElectronWindow from "../../electron/ElectronWindow.ts";
import * as DesktopIpc from "../../ipc/DesktopIpc.ts";
import * as DesktopClientSettings from "../../settings/DesktopClientSettings.ts";
import * as DesktopWindow from "../../window/DesktopWindow.ts";
import { channels } from "./canais.ts";
import { definirAcaoDeFecho, lerAcaoDeFecho, temIcone } from "./fecho.ts";
import { criarNotificacoes } from "./notificacao.ts";
import { guardarResposta, levarParagem, levarRespostas } from "./pendentes.ts";

const JocaNoticeToastAnswer = Schema.Struct({
  id: Schema.String,
  seen: Schema.String,
  action: Schema.NullOr(Schema.String),
});

const closeState = DesktopIpc.makeIpcMethod({
  channel: channels.closeState,
  payload: Schema.Void,
  result: JocaCloseState,
  handler: Effect.fn("joca.avisos.ipc.closeState")(() =>
    Effect.sync(() => ({ action: lerAcaoDeFecho(), icon: temIcone() })),
  ),
});

export const installIpc = Effect.gen(function* () {
  const ipc = yield* DesktopIpc.DesktopIpc;
  const clientSettings = yield* DesktopClientSettings.DesktopClientSettings;
  // Um ficheiro ilegível fica com a origem: fechar a janela não pára o trabalho.
  const guardadas = yield* clientSettings.get.pipe(Effect.orElseSucceed(() => Option.none()));
  if (Option.isSome(guardadas)) definirAcaoDeFecho(guardadas.value.jocaCloseAction);
  yield* ipc.handle(closeState);

  const electronWindow = yield* ElectronWindow.ElectronWindow;
  const desktopWindow = yield* DesktopWindow.DesktopWindow;
  const runFork = Effect.runForkWith(yield* Effect.context<never>());
  const notificacoes = criarNotificacoes((resposta) => {
    guardarResposta(resposta);
    runFork(
      Effect.gen(function* () {
        const main = yield* electronWindow.main;
        if (Option.isSome(main)) main.value.webContents.send(channels.noticeAction);
        // No window: it opens, and takes the answer once it listens.
        else yield* desktopWindow.revealOrCreateMain;
      }).pipe(Effect.ignoreCause({ log: true })),
    );
  });
  yield* ipc.handle(
    DesktopIpc.makeIpcMethod({
      channel: channels.noticePending,
      payload: Schema.Void,
      result: Schema.Array(JocaNoticeToastAnswer),
      handler: Effect.fn("joca.avisos.ipc.noticePending")(() => Effect.sync(levarRespostas)),
    }),
  );
  yield* ipc.handle(
    DesktopIpc.makeIpcMethod({
      channel: channels.stopPending,
      payload: Schema.Void,
      result: Schema.Boolean,
      handler: Effect.fn("joca.avisos.ipc.stopPending")(() => Effect.sync(levarParagem)),
    }),
  );
  yield* Effect.addFinalizer(() => Effect.sync(notificacoes.fecharTudo));
  yield* ipc.handle(
    DesktopIpc.makeIpcMethod({
      channel: channels.noticeShow,
      payload: JocaNoticeToast,
      result: Schema.Boolean,
      handler: Effect.fn("joca.avisos.ipc.noticeShow")((aviso) =>
        Effect.sync(() => notificacoes.mostrar(aviso)),
      ),
    }),
  );
  yield* ipc.handle(
    DesktopIpc.makeIpcMethod({
      channel: channels.noticeClose,
      payload: Schema.Array(Schema.String),
      result: Schema.Void,
      handler: Effect.fn("joca.avisos.ipc.noticeClose")((ids) =>
        Effect.sync(() => notificacoes.fechar(ids)),
      ),
    }),
  );
});
