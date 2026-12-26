// JOCA: COFRE-SRV — o desafio de uso único que um aparelho inscrito assina depois da biometria, e a
// verificação ES256 (P-256, r‖s de 64 bytes, `dsaEncoding: "ieee-p1363"`; nodejs.org/api/crypto.html,
// verificado 2026-12-01). Puro; verificar nunca lança.
// oxlint-disable-next-line effecttsgo/node-builtin-import -- ES256 verification over a JWK; Effect has no verifier.
import * as NodeCrypto from "node:crypto";

import type { P256PublicJwk } from "@t3tools/contracts";

import { JOCA_DESAFIO_PREFIXO } from "./tipos.ts";

const linha = (texto: string, maximo: number) => texto.replace(/[\r\n]+/g, " ").slice(0, maximo);

/** Five lines: prefix · pagamento|aparelho|cofre · id · summary (pt-PT, ≤ 200) · nonce. */
export const desafio = (input: {
  readonly tipo: "pagamento" | "aparelho" | "cofre";
  readonly id: string;
  readonly resumo: string;
  readonly nonce: string;
}): string =>
  [
    JOCA_DESAFIO_PREFIXO,
    input.tipo,
    linha(input.id, 200),
    linha(input.resumo, 200),
    input.nonce,
  ].join("\n");

/** 32 random bytes, base64url. */
export const novoNonce = (): string => NodeCrypto.randomBytes(32).toString("base64url");

export const verificarAssinatura = (
  jwk: P256PublicJwk,
  texto: string,
  assinaturaB64u: string,
): boolean => {
  try {
    const assinatura = Buffer.from(assinaturaB64u, "base64url");
    if (assinatura.length !== 64) return false;
    const key = NodeCrypto.createPublicKey({ key: { ...jwk }, format: "jwk" });
    return NodeCrypto.verify(
      "sha256",
      Buffer.from(texto, "utf8"),
      { key, dsaEncoding: "ieee-p1363" },
      assinatura,
    );
  } catch {
    return false;
  }
};
