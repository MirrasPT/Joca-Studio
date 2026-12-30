import { JocaOverlaySession, JocaOverlaySyncResult } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import * as ElectronWindow from "../../electron/ElectronWindow.ts";
import * as DesktopIpc from "../../ipc/DesktopIpc.ts";
import { seguirPagina } from "../pagina.ts";
import { channels } from "./canais.ts";
import { acabarSessoesDaPagina, sincronizarJanela, startJanela } from "./janela.ts";

export const installIpc = Effect.gen(function* () {
  const ipc = yield* DesktopIpc.DesktopIpc;
  const electronWindow = yield* ElectronWindow.ElectronWindow;
  // Uma página que recarrega ou rebenta já não responde aos botões das suas sessões.
  const seguir = seguirPagina(acabarSessoesDaPagina);
  yield* startJanela();
  yield* ipc.handle(
    DesktopIpc.makeIpcMethod({
      channel: channels.sync,
      payload: JocaOverlaySession,
      result: JocaOverlaySyncResult,
      handler: Effect.fn("joca.janela.ipc.sync")(function* (sessao) {
        const main = yield* electronWindow.main;
        if (Option.isSome(main)) seguir(main.value.webContents);
        return sincronizarJanela(sessao, "pagina");
      }),
    }),
  );
});
