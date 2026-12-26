import { JocaShortcutSetInput, JocaShortcutSetResult, JocaShortcutState } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";

import * as ElectronWindow from "../../electron/ElectronWindow.ts";
import * as DesktopIpc from "../../ipc/DesktopIpc.ts";
import { seguirPagina } from "../pagina.ts";
import {
  lerAtalhos,
  pedirAtalho,
  prepararLargada,
  startAtalhos,
  suspenderAtalhos,
} from "./atalhos.ts";
import { channels } from "./canais.ts";

/** Uma página que feche a meio da escolha não pode deixar os atalhos soltos. */
const SUSPENSAO_MAXIMA = "30 seconds";

const read = DesktopIpc.makeIpcMethod({
  channel: channels.read,
  payload: Schema.Void,
  result: Schema.Array(JocaShortcutState),
  handler: Effect.fn("joca.atalhos.ipc.read")(() => Effect.sync(lerAtalhos)),
});

export const installIpc = Effect.gen(function* () {
  const ipc = yield* DesktopIpc.DesktopIpc;
  const scope = yield* Scope.Scope;
  let voltar: Fiber.Fiber<void> | undefined;
  yield* startAtalhos;
  const electronWindow = yield* ElectronWindow.ElectronWindow;
  // O Esc é de uma gravação da página; sem ela, ninguém o largava e ficava preso em todo o computador.
  const seguir = seguirPagina(() => void pedirAtalho("joca.capture.cancel", null));
  yield* ipc.handle(
    DesktopIpc.makeIpcMethod({
      channel: channels.set,
      payload: JocaShortcutSetInput,
      result: JocaShortcutSetResult,
      handler: Effect.fn("joca.atalhos.ipc.set")(function* ({ command, shortcut }) {
        const main = yield* electronWindow.main;
        if (Option.isSome(main)) seguir(main.value.webContents);
        yield* prepararLargada;
        return pedirAtalho(command, shortcut);
      }),
    }),
  );
  yield* ipc.handle(read);
  yield* ipc.handle(
    DesktopIpc.makeIpcMethod({
      channel: channels.suspend,
      payload: Schema.Boolean,
      result: Schema.Void,
      handler: Effect.fn("joca.atalhos.ipc.suspend")(function* (suspenso) {
        if (voltar !== undefined) yield* Fiber.interrupt(voltar);
        voltar = undefined;
        suspenderAtalhos(suspenso);
        if (!suspenso) return;
        voltar = yield* Effect.sleep(SUSPENSAO_MAXIMA).pipe(
          Effect.andThen(Effect.sync(() => suspenderAtalhos(false))),
          Effect.forkIn(scope),
        );
      }),
    }),
  );
});
