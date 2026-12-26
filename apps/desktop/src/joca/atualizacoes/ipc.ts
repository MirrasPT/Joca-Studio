import { JocaGoBackResult, JocaPreviousVersion } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import * as DesktopIpc from "../../ipc/DesktopIpc.ts";
import { channels } from "./canais.ts";
import * as VersaoAnterior from "./VersaoAnterior.ts";

export const installIpc = Effect.gen(function* () {
  const ipc = yield* DesktopIpc.DesktopIpc;
  // Sem o serviço (testes da app) não há nada a que voltar.
  const voltar = Option.getOrElse(
    yield* Effect.serviceOption(VersaoAnterior.JocaVoltar),
    () => VersaoAnterior.semVoltar,
  );
  yield* ipc.handle(
    DesktopIpc.makeIpcMethod({
      channel: channels.previous,
      payload: Schema.Void,
      result: JocaPreviousVersion,
      handler: Effect.fn("joca.atualizacoes.ipc.previous")(() => voltar.ver),
    }),
  );
  yield* ipc.handle(
    DesktopIpc.makeIpcMethod({
      channel: channels.goBack,
      payload: Schema.String,
      result: JocaGoBackResult,
      handler: Effect.fn("joca.atualizacoes.ipc.goBack")((version) => voltar.voltar(version)),
    }),
  );
});
