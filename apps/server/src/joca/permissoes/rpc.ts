import {
  type JocaAssistantsSuspendInput,
  type JocaChatPermissionRemoveInput,
  type JocaChatYoloSetInput,
  type JocaPermissionDecideInput,
  JocaPermissionError,
  type JocaPermissionSetInput,
  type JocaPermissionsSubscribeInput,
  type JocaPermissionVoiceInput,
  type JocaRequestReadInput,
  WS_METHODS,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import * as ScheduledTaskService from "../../scheduledTasks/ScheduledTaskService.ts";
import { forkParked } from "../../serverActivation.ts";
import * as ServerSettings from "../../serverSettings.ts";
import { abrirInteiros } from "../avisos/inteiros.ts";
import { soSeRecusa } from "../avisos/pedido.ts";
import { retomar, soltarFilasEsquecidas } from "../copias/retomar.ts";
import { linguaDaPessoa } from "../gasto/frases.ts";
import * as JocaPermissoes from "./JocaPermissoes.ts";

/** What is kept is only that a person did it. */
const PESSOA = "owner";

/** `aparelho` is the session: a proof of reading is good for the device that asked for it. */
export const handlers = Effect.fn("jocaPermissoesHandlers")(function* (aparelho: string) {
  const permissoes = yield* JocaPermissoes.JocaPermissoes;
  const rotinas = yield* ScheduledTaskService.ScheduledTaskService;
  const sql = yield* Effect.serviceOption(SqlClient.SqlClient);
  const inteiros = yield* abrirInteiros;
  const settings = yield* ServerSettings.ServerSettingsService;
  const naoSeMostra = settings.getSettings.pipe(
    Effect.map(linguaDaPessoa),
    Effect.orElseSucceed(() => "en" as const),
    Effect.map(
      (lingua) => new JocaPermissionError({ reason: "not-found", detail: soSeRecusa(lingua) }),
    ),
  );
  const soltar = yield* Effect.context<Effect.Services<typeof retomar>>();
  yield* forkParked(soltarFilasEsquecidas(sql).pipe(Effect.provideContext(soltar)));
  return {
    [WS_METHODS.jocaPermissionsSubscribe]: ({ assistantId }: JocaPermissionsSubscribeInput) =>
      permissoes.mudancas(assistantId),
    [WS_METHODS.jocaPermissionDecide]: (input: JocaPermissionDecideInput) =>
      permissoes
        .decidir({ ...input, aparelho, by: PESSOA })
        .pipe(Effect.map((request) => ({ request }))),
    [WS_METHODS.jocaRequestRead]: ({ requestId }: JocaRequestReadInput) =>
      inteiros.mostrar(requestId, aparelho).pipe(
        Effect.filterOrElse(
          (whole) => whole !== null,
          () => Effect.flip(naoSeMostra),
        ),
      ),
    [WS_METHODS.jocaPermissionDecideByVoice]: (input: JocaPermissionVoiceInput) =>
      permissoes
        .decidirPorVoz({ ...input, by: PESSOA })
        .pipe(Effect.map((request) => ({ request }))),
    [WS_METHODS.jocaPermissionSet]: (input: JocaPermissionSetInput) =>
      permissoes
        .definir({ ...input, by: PESSOA })
        .pipe(Effect.map((permissions) => ({ permissions }))),
    [WS_METHODS.jocaChatPermissionRemove]: ({ id }: JocaChatPermissionRemoveInput) =>
      permissoes.retirarNoChat(id).pipe(Effect.map((chats) => ({ chats }))),
    [WS_METHODS.jocaChatYoloSet]: (input: JocaChatYoloSetInput) =>
      permissoes.definirYolo({ ...input, by: PESSOA }).pipe(Effect.map((yolo) => ({ yolo }))),
    [WS_METHODS.jocaAssistantsSuspend]: Effect.fn("jocaAssistantsSuspend")(function* ({
      suspended,
    }: JocaAssistantsSuspendInput) {
      const result = yield* permissoes.suspender(suspended, PESSOA);
      if (!suspended) {
        // Before anything that can fail. It does nothing more when no restore held work back.
        yield* retomar.pipe(Effect.provideContext(soltar));
        // The routines go back to their hours; the ones that were due meanwhile are not made up.
        yield* rotinas.announce;
      }
      return result;
    }),
  };
});

/** The one the rules and `/mcp` already use: `JocaRegMotor.layerServicos` builds it. */
export const services = Layer.effect(JocaPermissoes.JocaPermissoes, JocaPermissoes.JocaPermissoes);
