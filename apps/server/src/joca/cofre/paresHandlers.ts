// JOCA: COFRE-SRV — o que `joca_vault_peer` faz na máquina que recebe. Menos o `hello`, tudo vem assinado:
// quem pede é a chave que assinou e nunca o que o pedido diz de si. Um envelope abre-se com a chave de
// pares, corre aqui e a resposta segue selada. O acesso decide-se depois de abrir: uma ligação só de
// leitura só lê, como `McpToolAccess.writes` recusaria.
import { type EnvironmentId, OrchestratorMcpFailure } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import * as McpInvocationContext from "../../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../../mcp/McpToolAccess.ts";
import { PEDIDOS_DE_LEITURA } from "../copias/recebidas.ts";
import { selarPara } from "./cifra.ts";
import {
  eLigacao,
  type JocaVaultPeerParams,
  type JocaVaultPeerSuccess,
  JocaVaultPeerToolkit,
  lerPedidoDeCopia,
  lerPedidoDeMudanca,
  lerPedidoSelado,
  OPS_DE_LEITURA,
  textoDaResposta,
} from "./pares.ts";
import { JocaCofre } from "./tipos.ts";

const negado = (message: string) =>
  new OrchestratorMcpFailure({ code: "capability_denied", message });
const invalido = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });
const SO_LE = "This link was approved for read-only access.";

const ler = <A>(texto: string, decode: (texto: string) => A) =>
  Effect.try({ try: () => decode(texto), catch: () => invalido("That is not a vault request.") });

/** Exported for the tests of two machines, which answer through this same code. */
export const atenderLigacao = Effect.fn("JocaCofre.atenderLigacao")(function* (
  cofre: JocaCofre["Service"],
  ligacao: { readonly environmentId: EnvironmentId; readonly soLe: boolean },
  input: typeof JocaVaultPeerParams.Type,
): Effect.fn.Return<typeof JocaVaultPeerSuccess.Type, OrchestratorMcpFailure> {
  const { environmentId, soLe } = ligacao;
  if (input.hello !== undefined) {
    return yield* cofre
      .cumprimentar(input.hello === "vault")
      .pipe(Effect.mapError(() => negado("This machine does not keep the vault.")));
  }
  if (input.signed !== undefined) {
    const aberto = yield* cofre.abrirPedido({ signed: input.signed }, environmentId);
    if (aberto === "renovar") return { renew: true };
    if (aberto === "recusado") return yield* negado("The request is not signed for this machine.");
    if (aberto.tipo === "copia") {
      const pedido = yield* ler(aberto.pedido, lerPedidoDeCopia);
      if (soLe && !PEDIDOS_DE_LEITURA.has(pedido.op)) return yield* negado(SO_LE);
      return { backup: yield* cofre.copiaRecebida(pedido, aberto.impressao) };
    }
    const pedido = yield* ler(aberto.pedido, lerPedidoDeMudanca);
    if (soLe && pedido.op !== "confirmar") return yield* negado(SO_LE);
    return {
      move: yield* cofre
        .receberMudanca(pedido, aberto.impressao)
        .pipe(Effect.mapError((error) => invalido(error.detail))),
    };
  }
  if (input.envelope === undefined) {
    return yield* invalido("Send `hello`, `envelope` or `signed`.");
  }
  const status = yield* cofre.estado;
  if (status.host !== null) return { movedTo: status.host.environmentId };
  if (status.state !== "open") return yield* negado("This machine does not keep the vault.");
  const aberto = yield* cofre.abrirPedido({ envelope: input.envelope }, environmentId);
  if (aberto === "renovar") return { renew: true };
  if (aberto === "recusado" || aberto.replyKey === null) {
    return yield* negado("The request is not signed for this machine.");
  }
  const { replyKey } = aberto;
  const pedido = yield* ler(aberto.pedido, lerPedidoSelado);
  if (!OPS_DE_LEITURA.has(pedido.op) && soLe) {
    return yield* negado(
      "This link was approved for read-only access, so it cannot use saved passwords.",
    );
  }
  const resposta = yield* cofre
    .executarDeFora(pedido, aberto.impressao)
    .pipe(Effect.mapError((error) => negado(error.detail)));
  const respostaEmTexto = yield* textoDaResposta(resposta).pipe(
    Effect.mapError(() => invalido("The answer could not be sealed.")),
  );
  return yield* Effect.try({
    try: () => ({ envelope: selarPara(replyKey, respostaEmTexto) }),
    catch: () => invalido("`replyKey` is not a P-256 public key."),
  });
});

export const layer = McpToolAccess.toLayer(
  JocaVaultPeerToolkit,
  Effect.gen(function* () {
    const cofre = yield* Effect.serviceOption(JocaCofre);
    return {
      joca_vault_peer: McpToolAccess.reads((input) =>
        Effect.gen(function* () {
          const scope = yield* McpInvocationContext.McpInvocationContext;
          if (!eLigacao(scope)) {
            return yield* negado("joca_vault_peer is only for linked environments.");
          }
          if (Option.isNone(cofre)) return yield* negado("This machine does not keep the vault.");
          const soLe = scope.client?.access === "read-only";
          return yield* atenderLigacao(
            cofre.value,
            { environmentId: scope.environmentId, soLe },
            input,
          );
        }),
      ),
    };
  }),
);
