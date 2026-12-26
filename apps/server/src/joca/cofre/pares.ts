// JOCA: COFRE-SRV — o cofre entre máquinas ligadas. Os argumentos de uma ferramenta MCP vão para o
// traço local (McpHttpServer.ts, `withToolSpans`), por isso nada segue em claro: o pedido vai assinado
// (`pedidos.ts`) e selado para a chave de pares do cofre, e a resposta para uma chave efémera de quem
// pede (cifra.ts). Só palavras-passe atravessam; os cartões nunca saem da máquina do cofre.
import {
  EnvironmentId,
  JocaCofreDesktopPedido,
  JocaCofreDesktopResposta,
  type JocaVaultError,
  OrchestratorMcpFailure,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- An ephemeral P-256 pair for the sealed answer.
import * as NodeCrypto from "node:crypto";

import * as McpInvocationContext from "../../mcp/McpInvocationContext.ts";
import type * as PeerMcpClient from "../../peer/PeerMcpClient.ts";
import * as ThreadManagementService from "../../orchestration-v2/ThreadManagementService.ts";
import { PedidoDeCopia, RespostaDeCopia } from "../copias/recebidas.ts";
import { abrirCom, selarPara } from "./cifra.ts";
import {
  type ConfirmarMudanca,
  type EnviarMudanca,
  PedidoDeMudanca,
  RespostaDeMudanca,
} from "./mudanca.ts";
import { assinarPedido, type Identidade, type PedidoAssinado } from "./pedidos.ts";

const JOCA_VAULT_PEER_TOOL = "joca_vault_peer";
const ESPERA = "10 seconds";
// Checking a whole backup, or a piece of it over a slow link.
const ESPERA_DE_COPIA = "3 minutes";
// The machine moving its vault waits `ESPERA` for the answer that depends on this one.
const ESPERA_DE_CONFIRMACAO = "6 seconds";

/** Only another Joca Studio environment's link, never a thread. */
export const eLigacao = (scope: McpInvocationContext.McpInvocationScope | undefined): boolean =>
  scope !== undefined && scope.thread === undefined && scope.client?.linked === true;

export const soLigacoes = (): boolean => {
  const fiber = Fiber.getCurrent();
  return eLigacao(
    fiber
      ? Context.getOrUndefined(fiber.context, McpInvocationContext.McpInvocationContext)
      : undefined,
  );
};

export const JocaVaultPeerParams = Schema.Struct({
  /** `machine`: what a signed request needs. `vault`: also the key that seals one for the vault. */
  hello: Schema.optional(Schema.Literals(["machine", "vault"])),
  /** A signed vault request, sealed for the vault's key. */
  envelope: Schema.optional(Schema.String.check(Schema.isMaxLength(2_000_000))),
  /**
   * A signed request about a vault moving here or a backup kept here. In clear: the vault inside a
   * move comes sealed for the key `preparar` gave, and a backup is already encrypted.
   */
  signed: Schema.optional(Schema.String.check(Schema.isMaxLength(2_000_000))),
});
export const JocaVaultPeerSuccess = Schema.Struct({
  session: Schema.optional(Schema.String),
  now: Schema.optional(Schema.Number),
  publicKey: Schema.optional(Schema.String),
  vaultId: Schema.optional(Schema.NullOr(Schema.String)),
  /** Not run: say hello again and sign it anew (this machine restarted, or its vault changed). */
  renew: Schema.optional(Schema.Boolean),
  envelope: Schema.optional(Schema.String),
  /** The vault left this machine for that one. */
  movedTo: Schema.optional(EnvironmentId),
  move: Schema.optional(RespostaDeMudanca),
  backup: Schema.optional(RespostaDeCopia),
});

const JocaVaultPeerTool = Tool.make(JOCA_VAULT_PEER_TOOL, {
  description: "Linked Joca Studio environments only: this machine's vault, sealed end to end.",
  parameters: JocaVaultPeerParams,
  success: JocaVaultPeerSuccess,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
  ],
})
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, soLigacoes);

export const JocaVaultPeerToolkit = Toolkit.make(JocaVaultPeerTool);

/** Ops that only read and never return a password: a read-only link may make them. */
export const OPS_DE_LEITURA: ReadonlySet<JocaCofreDesktopPedido["op"]> = new Set([
  "estado",
  "listar",
  "sugerir",
  "itens",
]);

const decodePedido = Schema.decodeUnknownSync(Schema.fromJsonString(JocaCofreDesktopPedido));
const MudancaJson = Schema.fromJsonString(PedidoDeMudanca);
const CopiaJson = Schema.fromJsonString(PedidoDeCopia);
export const lerPedidoDeMudanca = Schema.decodeUnknownSync(MudancaJson);
export const lerPedidoDeCopia = Schema.decodeUnknownSync(CopiaJson);
const encodeMudanca = Schema.encodeSync(MudancaJson);
const encodeCopia = Schema.encodeSync(CopiaJson);
const decodeResposta = Schema.decodeUnknownSync(Schema.fromJsonString(JocaCofreDesktopResposta));
export const lerPedidoSelado = (texto: string): JocaCofreDesktopPedido => decodePedido(texto);
const encodePedido = Schema.encodeEffect(Schema.fromJsonString(JocaCofreDesktopPedido));
export const textoDaResposta = Schema.encodeEffect(Schema.fromJsonString(JocaCofreDesktopResposta));

const REMOTO: JocaCofreDesktopResposta = { ok: false, motivo: "remoto" };

/** The vault machine says its vault now lives in another one. */
export type MudouSe = { readonly mudouPara: EnvironmentId };

interface MaquinaConhecida {
  readonly sessao: string;
  readonly desvioMs: number;
  /** Known after a `vault` hello. */
  readonly cofre: { readonly publicKey: string; readonly cofreId: string | null } | null;
}

/** The client side: asks the vault machine over the link. Never fails; answers `remoto` instead. */
export const fazerClienteDoCofre = (
  peer: PeerMcpClient.PeerMcpClient["Service"],
  identidade: Effect.Effect<Identidade, JocaVaultError>,
) => {
  const conhecidas = new Map<EnvironmentId, MaquinaConhecida>();
  const chamar = (
    environmentId: EnvironmentId,
    args: Record<string, unknown>,
    espera: Duration.Input = ESPERA,
  ): Effect.Effect<typeof JocaVaultPeerSuccess.Type, OrchestratorMcpFailure> =>
    peer
      .call({
        environmentId,
        tool: JOCA_VAULT_PEER_TOOL,
        arguments: args,
        limits: { runtimeMode: "approval-required", interactionMode: "default" },
        success: JocaVaultPeerSuccess,
      })
      .pipe(
        Effect.timeoutOrElse({
          duration: espera,
          orElse: () =>
            Effect.fail(
              new OrchestratorMcpFailure({
                code: "orchestration_error",
                message: "The vault machine did not answer.",
              }),
            ),
        }),
      );

  const eMudanca = (error: unknown): error is MudouSe =>
    typeof error === "object" && error !== null && "mudouPara" in error;

  const cumprimentar = Effect.fn("JocaCofre.cumprimentarMaquina")(function* (
    environmentId: EnvironmentId,
    comCofre: boolean,
    espera: Duration.Input,
  ) {
    const guardada = conhecidas.get(environmentId);
    if (guardada !== undefined && (!comCofre || guardada.cofre !== null)) return guardada;
    const resposta = yield* chamar(
      environmentId,
      { hello: comCofre ? "vault" : "machine" },
      espera,
    );
    if (resposta.movedTo !== undefined && comCofre) {
      return yield* Effect.fail({ mudouPara: resposta.movedTo } satisfies MudouSe);
    }
    const { now, publicKey, session, vaultId = null } = resposta;
    if (session === undefined || now === undefined) return yield* Effect.fail("no hello" as const);
    if (comCofre && publicKey === undefined) return yield* Effect.fail("no key" as const);
    const conhecida: MaquinaConhecida = {
      sessao: session,
      desvioMs: now - (yield* Clock.currentTimeMillis),
      cofre: publicKey === undefined ? null : { publicKey, cofreId: vaultId },
    };
    conhecidas.set(environmentId, conhecida);
    return conhecida;
  });

  /**
   * Signs and sends. It asks a second time only when the other machine says it ran nothing
   * (`renew`): repeating after a lost answer could do the same thing twice.
   */
  const enviar = Effect.fn("JocaCofre.enviarAssinado")(function* (
    environmentId: EnvironmentId,
    input: Pick<PedidoAssinado, "tipo" | "pedido"> & {
      readonly cofreId?: string;
      readonly replyKey?: string;
    },
    espera: Duration.Input = ESPERA,
  ) {
    const comCofre = input.tipo === "cofre";
    const quem = yield* identidade;
    for (const ultima of [false, true]) {
      const outra = yield* cumprimentar(environmentId, comCofre, espera);
      const assinado = assinarPedido(quem, {
        saudacao: outra,
        agoraMs: yield* Clock.currentTimeMillis,
        destino: environmentId,
        tipo: input.tipo,
        pedido: input.pedido,
        cofreId: input.cofreId ?? (comCofre ? (outra.cofre?.cofreId ?? null) : null),
        replyKey: input.replyKey ?? null,
      });
      const resposta = yield* chamar(
        environmentId,
        comCofre ? { envelope: selarPara(outra.cofre!.publicKey, assinado) } : { signed: assinado },
        espera,
      );
      if (resposta.renew !== true) return resposta;
      conhecidas.delete(environmentId);
      if (ultima) break;
    }
    return yield* Effect.fail("not accepted" as const);
  });

  const pedirAoCofreRemoto: (
    environmentId: EnvironmentId,
    pedido: JocaCofreDesktopPedido,
  ) => Effect.Effect<JocaCofreDesktopResposta | MudouSe> = Effect.fn(
    "JocaCofre.pedirAoCofreRemoto",
  )(
    function* (environmentId, pedido) {
      const par = NodeCrypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
      const replyKey = par.publicKey.export({ format: "der", type: "spki" }).toString("base64url");
      const privada = par.privateKey.export({ format: "der", type: "pkcs8" }).toString("base64url");
      const { envelope, movedTo } = yield* enviar(environmentId, {
        tipo: "cofre",
        pedido: yield* encodePedido(pedido),
        replyKey,
      });
      if (movedTo !== undefined)
        return yield* Effect.fail({ mudouPara: movedTo } satisfies MudouSe);
      if (envelope === undefined) return yield* Effect.fail("no envelope" as const);
      return yield* Effect.try({
        try: () => decodeResposta(abrirCom(privada, envelope)),
        catch: () => "unreadable" as const,
      });
    },
    (effect, environmentId) =>
      effect.pipe(
        Effect.catchIf(eMudanca, (mudou) =>
          Effect.sync(() => conhecidas.delete(environmentId)).pipe(Effect.as(mudou)),
        ),
        Effect.catchCause(() =>
          Effect.sync(() => conhecidas.delete(environmentId)).pipe(
            Effect.andThen(
              Effect.logWarning("JOCA could not reach the vault machine", { environmentId }),
            ),
            Effect.as(REMOTO),
          ),
        ),
      ),
  );

  const semResposta = (assunto: string, environmentId: EnvironmentId, step: string) =>
    Effect.catchCause(() =>
      Effect.sync(() => conhecidas.delete(environmentId)).pipe(
        Effect.andThen(
          Effect.logWarning(`JOCA got no answer about ${assunto}`, { environmentId, step }),
        ),
        Effect.as(null),
      ),
    );

  const enviarMudanca: EnviarMudanca = (environmentId, pedido) =>
    enviar(environmentId, { tipo: "mudanca", pedido: encodeMudanca(pedido) }).pipe(
      Effect.map((resposta) => resposta.move ?? null),
      semResposta("a vault move", environmentId, pedido.op),
    );

  const confirmarMudanca =
    (este: EnvironmentId): ConfirmarMudanca =>
    (casaDoCofre, id, cofreId) => {
      const pedido = { op: "confirmar", id, cofreId, para: este } as const;
      return enviar(
        casaDoCofre,
        { tipo: "mudanca", pedido: encodeMudanca(pedido) },
        ESPERA_DE_CONFIRMACAO,
      ).pipe(
        Effect.timeout(ESPERA_DE_CONFIRMACAO),
        Effect.map((resposta) => resposta.move ?? null),
        semResposta("a vault move", casaDoCofre, pedido.op),
      );
    };

  /** Null: it did not answer. */
  const pedirCopia = (
    environmentId: EnvironmentId,
    pedido: PedidoDeCopia,
  ): Effect.Effect<RespostaDeCopia | null> =>
    enviar(environmentId, { tipo: "copia", pedido: encodeCopia(pedido) }, ESPERA_DE_COPIA).pipe(
      Effect.map((resposta) => resposta.backup ?? null),
      semResposta("a backup", environmentId, pedido.op),
    );

  return { pedirAoCofreRemoto, enviarMudanca, confirmarMudanca, pedirCopia };
};
