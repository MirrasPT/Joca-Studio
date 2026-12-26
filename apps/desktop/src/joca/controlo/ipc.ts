import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import * as DesktopIpc from "../../ipc/DesktopIpc.ts";
import { channels } from "./canais.ts";
import { startControlo } from "./ligacao.ts";
import { controloAtual } from "./ponte.ts";

const acao = (channel: string, fazer: () => void) =>
  DesktopIpc.makeIpcMethod({
    channel,
    payload: Schema.Void,
    result: Schema.Void,
    handler: () => Effect.sync(fazer),
  });

export const installIpc = Effect.gen(function* () {
  const ipc = yield* DesktopIpc.DesktopIpc;
  yield* startControlo;
  yield* ipc.handle(acao(channels.stop, () => controloAtual()?.parar()));
  yield* ipc.handle(acao(channels.resume, () => controloAtual()?.retomar()));
  yield* ipc.handle(acao(channels.shortcutChanged, () => controloAtual()?.atalhoMudou()));
  yield* ipc.handle(
    DesktopIpc.makeIpcMethod({
      channel: channels.voice,
      payload: Schema.Literals(["stop", "hold", "release"]),
      result: Schema.Struct({ inUse: Schema.Boolean }),
      handler: (heard) => Effect.sync(() => ({ inUse: controloAtual()?.porVoz(heard) ?? false })),
    }),
  );
  yield* ipc.handle(
    DesktopIpc.makeIpcMethod({
      channel: channels.state,
      payload: Schema.Void,
      result: Schema.Struct({ stopped: Schema.Boolean }),
      handler: () => Effect.sync(() => ({ stopped: controloAtual()?.parado() ?? false })),
    }),
  );
});
