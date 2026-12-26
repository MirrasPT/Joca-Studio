// Joca Studio — quem pede ao cofre de outra máquina. A ligação só traz uma sessão e um nome escolhido por
// quem se liga, por isso cada máquina assina com uma chave sua, e a impressão dessa chave é a identidade.
// Vai assinado tudo o que mudaria o sentido do pedido se fosse trocado. A `sessao` é sorteada por quem
// recebe em cada arranque, porque os números já vistos vivem em memória.
import { EnvironmentId } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Ed25519 signatures and digests; Effect has none of them.
import * as NodeCrypto from "node:crypto";

const CONTEXTO = "joca-pedido-v1\n";
/** A large backup piece over a slow link still arrives in time. */
const VALIDO_MS = 3 * 60 * 1000;
const MAX_VISTOS = 200_000;
/** For each machine, so one that floods stops only itself. A backup sends one request per MiB. */
const MAX_POR_MAQUINA = 40_000;
const ASSINATURA = 86;

export interface Identidade {
  /** SHA-256 of the public key, in hex: also a folder name on any disk. */
  readonly impressao: string;
  readonly publica: string;
  readonly assinar: (texto: string) => string;
}

export const IMPRESSAO = /^[0-9a-f]{64}$/;

const lerPublica = (spki: string) => {
  const chave = NodeCrypto.createPublicKey({
    key: Buffer.from(spki, "base64url"),
    format: "der",
    type: "spki",
  });
  if (chave.asymmetricKeyType !== "ed25519") throw new Error("Not a machine key.");
  return chave;
};

const impressaoDe = (chave: NodeCrypto.KeyObject) =>
  NodeCrypto.createHash("sha256")
    .update(chave.export({ format: "der", type: "spki" }))
    .digest("hex");

/** A new private key for this machine (PKCS#8, base64url). */
export const novaChaveDeMaquina = (): string =>
  NodeCrypto.generateKeyPairSync("ed25519")
    .privateKey.export({ format: "der", type: "pkcs8" })
    .toString("base64url");

/** Throws when it is not a machine key. */
export const identidadeDe = (privadaPkcs8: string): Identidade => {
  const privada = NodeCrypto.createPrivateKey({
    key: Buffer.from(privadaPkcs8, "base64url"),
    format: "der",
    type: "pkcs8",
  });
  const publica = NodeCrypto.createPublicKey(privada)
    .export({ format: "der", type: "spki" })
    .toString("base64url");
  return {
    impressao: impressaoDe(lerPublica(publica)),
    publica,
    assinar: (texto) =>
      NodeCrypto.sign(null, Buffer.from(CONTEXTO + texto, "utf8"), privada).toString("base64url"),
  };
};

const Pedido = Schema.Struct({
  versao: Schema.Literal(1),
  sessao: Schema.String,
  numero: Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{22,64}$/)),
  expiraEm: Schema.Number,
  destino: EnvironmentId,
  /** The vault it is about; null for backups kept for another machine. */
  cofreId: Schema.NullOr(Schema.String),
  chave: Schema.String,
  /** Where the answer is sealed to. */
  replyKey: Schema.NullOr(Schema.String),
  tipo: Schema.Literals(["cofre", "mudanca", "copia"]),
  pedido: Schema.String,
});
const PedidoJson = Schema.fromJsonString(Pedido);
const decodePedido = Schema.decodeUnknownSync(PedidoJson);
const encodePedido = Schema.encodeSync(PedidoJson);

/** What the machine that receives says first. */
export interface Saudacao {
  readonly sessao: string;
  /** Its clock minus this one's. */
  readonly desvioMs: number;
}

export const assinarPedido = (
  identidade: Identidade,
  input: Omit<typeof Pedido.Type, "versao" | "sessao" | "numero" | "expiraEm" | "chave"> & {
    readonly saudacao: Saudacao;
    readonly agoraMs: number;
  },
): string => {
  const { agoraMs, saudacao, ...resto } = input;
  const texto = encodePedido({
    ...resto,
    versao: 1,
    sessao: saudacao.sessao,
    numero: NodeCrypto.randomBytes(18).toString("base64url"),
    expiraEm: agoraMs + saudacao.desvioMs + VALIDO_MS,
    chave: identidade.publica,
  });
  return `${identidade.assinar(texto)}.${texto}`;
};

export interface PedidoAssinado {
  readonly impressao: string;
  readonly tipo: "cofre" | "mudanca" | "copia";
  readonly pedido: string;
  readonly cofreId: string | null;
  readonly replyKey: string | null;
}

/** One per server: remembers the numbers already used until they expire. */
export const fazerVerificador = () => {
  const sessao = NodeCrypto.randomBytes(16).toString("base64url");
  const vistos = new Map<string, { readonly expira: number; readonly quem: string }>();
  const porMaquina = new Map<string, number>();
  const cheio = (quem: string) =>
    vistos.size >= MAX_VISTOS || (porMaquina.get(quem) ?? 0) >= MAX_POR_MAQUINA;
  const contar = (quem: string, mais: 1 | -1) => {
    const quantos = (porMaquina.get(quem) ?? 0) + mais;
    if (quantos === 0) porMaquina.delete(quem);
    else porMaquina.set(quem, quantos);
  };

  /** `renovar`: well signed, but too late or for an earlier start of this server. Not run. */
  const verificar = (
    assinado: string,
    destino: EnvironmentId,
    agoraMs: number,
  ): PedidoAssinado | "renovar" | "recusado" => {
    if (assinado[ASSINATURA] !== ".") return "recusado";
    const texto = assinado.slice(ASSINATURA + 1);
    let pedido: typeof Pedido.Type;
    let impressao: string;
    try {
      pedido = decodePedido(texto);
      const chave = lerPublica(pedido.chave);
      const assinatura = Buffer.from(assinado.slice(0, ASSINATURA), "base64url");
      if (!NodeCrypto.verify(null, Buffer.from(CONTEXTO + texto, "utf8"), chave, assinatura)) {
        return "recusado";
      }
      impressao = impressaoDe(chave);
    } catch {
      return "recusado";
    }
    if (pedido.destino !== destino) return "recusado";
    if (pedido.sessao !== sessao || pedido.expiraEm <= agoraMs) return "renovar";
    if (!(pedido.expiraEm <= agoraMs + 2 * VALIDO_MS)) return "recusado";
    if (vistos.has(pedido.numero)) return "recusado";
    if (cheio(impressao)) {
      for (const [numero, { expira, quem }] of vistos) {
        if (expira <= agoraMs && vistos.delete(numero)) contar(quem, -1);
      }
      if (cheio(impressao)) return "recusado";
    }
    vistos.set(pedido.numero, { expira: pedido.expiraEm, quem: impressao });
    contar(impressao, 1);
    return {
      impressao,
      tipo: pedido.tipo,
      pedido: pedido.pedido,
      cofreId: pedido.cofreId,
      replyKey: pedido.replyKey,
    };
  };

  return { sessao, verificar };
};
