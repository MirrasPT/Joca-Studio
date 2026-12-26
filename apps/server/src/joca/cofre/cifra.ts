// JOCA: COFRE-SRV — a cifra do cofre, pura. Em repouso: "JCOF1" ‖ nonce(12) ‖ tag(16) ‖
// AES-256-GCM(json), AAD "joca-cofre-v1". Entre máquinas (ECIES): ephemeralPub(65) ‖ nonce(12) ‖
// tag(16) ‖ ct, chave = HKDF-SHA256(ECDH P-256, info "joca-cofre-par-v1"), em base64url.
// node:crypto (nodejs.org/api/crypto.html, verificado 2026-12-01).
// oxlint-disable-next-line effecttsgo/node-builtin-import -- AES-GCM, ECDH and HKDF; Effect has none of them.
import * as NodeCrypto from "node:crypto";

import { JOCA_COFRE_AAD, JOCA_COFRE_MAGIC, JOCA_COFRE_PAR_INFO } from "./tipos.ts";

const MAGIC = Buffer.from(JOCA_COFRE_MAGIC, "utf8");
const AAD = Buffer.from(JOCA_COFRE_AAD, "utf8");
const NONCE = 12;
const TAG = 16;
const PUBLICA_CRUA = 65;

const selar = (chave: Uint8Array, texto: Uint8Array, aad?: Buffer) => {
  const nonce = NodeCrypto.randomBytes(NONCE);
  const cifra = NodeCrypto.createCipheriv("aes-256-gcm", chave, nonce);
  if (aad !== undefined) cifra.setAAD(aad);
  const corpo = Buffer.concat([cifra.update(texto), cifra.final()]);
  return { nonce, tag: cifra.getAuthTag(), corpo };
};

const abrir = (chave: Uint8Array, nonce: Buffer, tag: Buffer, corpo: Buffer, aad?: Buffer) => {
  const decifra = NodeCrypto.createDecipheriv("aes-256-gcm", chave, nonce);
  if (aad !== undefined) decifra.setAAD(aad);
  decifra.setAuthTag(tag);
  return Buffer.concat([decifra.update(corpo), decifra.final()]);
};

export const selarCofre = (chave: Uint8Array, json: string): Uint8Array => {
  const { nonce, tag, corpo } = selar(chave, Buffer.from(json, "utf8"), AAD);
  return Buffer.concat([MAGIC, nonce, tag, corpo]);
};

/** Throws on a wrong key, a changed byte or another format. */
export const abrirCofre = (chave: Uint8Array, bytes: Uint8Array): string => {
  const dados = Buffer.from(bytes);
  if (dados.length < MAGIC.length + NONCE + TAG || !dados.subarray(0, MAGIC.length).equals(MAGIC)) {
    throw new Error("Not a vault file.");
  }
  const nonce = dados.subarray(MAGIC.length, MAGIC.length + NONCE);
  const tag = dados.subarray(MAGIC.length + NONCE, MAGIC.length + NONCE + TAG);
  return abrir(chave, nonce, tag, dados.subarray(MAGIC.length + NONCE + TAG), AAD).toString("utf8");
};

/** The vault's static pair key: PKCS#8 private and SPKI public, both base64url. */
export const novaChaveDePares = (): {
  readonly privadaPkcs8: string;
  readonly publicaSpki: string;
} => {
  const { privateKey, publicKey } = NodeCrypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  return {
    privadaPkcs8: privateKey.export({ format: "der", type: "pkcs8" }).toString("base64url"),
    publicaSpki: publicKey.export({ format: "der", type: "spki" }).toString("base64url"),
  };
};

export const publicaDe = (privadaPkcs8B64u: string): string =>
  NodeCrypto.createPublicKey(
    NodeCrypto.createPrivateKey({
      key: Buffer.from(privadaPkcs8B64u, "base64url"),
      format: "der",
      type: "pkcs8",
    }),
  )
    .export({ format: "der", type: "spki" })
    .toString("base64url");

const chaveDoPar = (privada: NodeCrypto.KeyObject, publica: NodeCrypto.KeyObject) =>
  Buffer.from(
    NodeCrypto.hkdfSync(
      "sha256",
      NodeCrypto.diffieHellman({ privateKey: privada, publicKey: publica }),
      Buffer.alloc(0),
      JOCA_COFRE_PAR_INFO,
      32,
    ),
  );

/** Seals `texto` for the holder of the private key behind `publicaSpkiB64u`. */
export const selarPara = (publicaSpkiB64u: string, texto: string): string => {
  const destino = NodeCrypto.createPublicKey({
    key: Buffer.from(publicaSpkiB64u, "base64url"),
    format: "der",
    type: "spki",
  });
  const efemera = NodeCrypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = efemera.publicKey.export({ format: "jwk" });
  // Uncompressed point: 0x04 ‖ x ‖ y.
  const crua = Buffer.concat([
    Buffer.from([4]),
    Buffer.from(jwk.x ?? "", "base64url"),
    Buffer.from(jwk.y ?? "", "base64url"),
  ]);
  const { nonce, tag, corpo } = selar(
    chaveDoPar(efemera.privateKey, destino),
    Buffer.from(texto, "utf8"),
  );
  return Buffer.concat([crua, nonce, tag, corpo]).toString("base64url");
};

/** Throws when the envelope was not sealed for this private key or was changed. */
export const abrirCom = (privadaPkcs8B64u: string, envelope: string): string => {
  const dados = Buffer.from(envelope, "base64url");
  if (dados.length < PUBLICA_CRUA + NONCE + TAG || dados[0] !== 4) {
    throw new Error("Not a vault envelope.");
  }
  const crua = dados.subarray(0, PUBLICA_CRUA);
  const efemera = NodeCrypto.createPublicKey({
    key: {
      kty: "EC",
      crv: "P-256",
      x: crua.subarray(1, 33).toString("base64url"),
      y: crua.subarray(33, 65).toString("base64url"),
    },
    format: "jwk",
  });
  const privada = NodeCrypto.createPrivateKey({
    key: Buffer.from(privadaPkcs8B64u, "base64url"),
    format: "der",
    type: "pkcs8",
  });
  const nonce = dados.subarray(PUBLICA_CRUA, PUBLICA_CRUA + NONCE);
  const tag = dados.subarray(PUBLICA_CRUA + NONCE, PUBLICA_CRUA + NONCE + TAG);
  return abrir(
    chaveDoPar(privada, efemera),
    nonce,
    tag,
    dados.subarray(PUBLICA_CRUA + NONCE + TAG),
  ).toString("utf8");
};

/** The vault key from the desktop bootstrap: exactly 32 bytes of base64, or null. */
export const chaveDoArranque = (base64: string): Uint8Array | null => {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) return null;
  const bytes = Buffer.from(base64, "base64");
  return bytes.length === 32 ? new Uint8Array(bytes) : null;
};
