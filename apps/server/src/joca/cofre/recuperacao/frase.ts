// Joca Studio — a frase de recuperação do cofre, pura. 12 palavras BIP39 = 128 bits sorteados + 4 de
// controlo (uma palavra trocada nota-se antes de tentar abrir). A frase nunca se guarda: abre, por
// scrypt (N=2^17, r=8, p=1; o mínimo da OWASP para scrypt, ~130 MB), o embrulho AES-256-GCM da
// chave das cópias. O scrypt só pesa a quem adivinha: 128 bits já chegam, mas quem apanhar parte do
// papel tem de o pagar em cada tentativa.
// A chave das cópias (256 bits, dentro do cofre) cifra as cópias diárias sem pedir a frase; cada
// máquina recebe só a sua derivação (HKDF com a impressão da chave que assinou o pedido), que não abre
// as cópias das outras.
// oxlint-disable-next-line effecttsgo/node-builtin-import -- scrypt, HKDF and AES-GCM; Effect has none of them.
import * as NodeCrypto from "node:crypto";
import * as NodeUtil from "node:util";

import { PALAVRAS_EN, PALAVRAS_PT } from "./palavras.ts";

const PALAVRAS_DA_FRASE = 12;
/** Fixed by this name: a copy cannot ask for other costs. */
export const KDF_DA_FRASE = "scrypt-n17-r8-p1";
const CUSTO = { N: 2 ** 17, r: 8, p: 1, maxmem: 192 * 1024 * 1024 };
const AAD = Buffer.from("joca-recuperacao-v1", "utf8");
const NONCE = 12;
const TAG = 16;

export type LinguaDaFrase = "pt" | "en";
const LISTAS: Record<LinguaDaFrase, ReadonlyArray<string>> = { pt: PALAVRAS_PT, en: PALAVRAS_EN };

/** What opens a copy with the phrase: harmless without it, so it travels in clear in each copy. */
export interface EmbrulhoDaFrase {
  readonly kdf: typeof KDF_DA_FRASE;
  readonly sal: string;
  readonly chave: string;
}

const controlo = (entropia: Uint8Array) =>
  NodeCrypto.createHash("sha256").update(entropia).digest()[0]! >> 4;

/** 16 bytes → 12 words (BIP39). */
export const palavrasDe = (entropia: Uint8Array, lingua: LinguaDaFrase): ReadonlyArray<string> => {
  let valor = 0n;
  for (const byte of entropia) valor = (valor << 8n) | BigInt(byte);
  valor = (valor << 4n) | BigInt(controlo(entropia));
  const palavras: Array<string> = [];
  for (let i = 0; i < PALAVRAS_DA_FRASE; i++) {
    palavras.unshift(LISTAS[lingua][Number(valor & 2047n)]!);
    valor >>= 11n;
  }
  return palavras;
};

export const novaFrase = (lingua: LinguaDaFrase): ReadonlyArray<string> =>
  palavrasDe(NodeCrypto.randomBytes(16), lingua);

/** As typed: case, accents, line breaks and numbering do not count. */
export const palavrasEscritas = (texto: string): ReadonlyArray<string> =>
  texto
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter((palavra) => palavra !== "");

/** The 16 bytes behind a typed phrase, or null (not 12 words, unknown word, wrong check). */
export const entropiaDaFrase = (texto: string): Uint8Array | null => {
  const palavras = palavrasEscritas(texto);
  if (palavras.length !== PALAVRAS_DA_FRASE) return null;
  for (const lista of [PALAVRAS_PT, PALAVRAS_EN]) {
    const indices = palavras.map((palavra) => lista.indexOf(palavra));
    if (indices.includes(-1)) continue;
    let valor = 0n;
    for (const indice of indices) valor = (valor << 11n) | BigInt(indice);
    const soma = Number(valor & 15n);
    valor >>= 4n;
    const entropia = new Uint8Array(16);
    for (let i = 15; i >= 0; i--) {
      entropia[i] = Number(valor & 255n);
      valor >>= 8n;
    }
    return controlo(entropia) === soma ? entropia : null;
  }
  return null;
};

const scrypt = NodeUtil.promisify<Uint8Array, Uint8Array, number, NodeCrypto.ScryptOptions, Buffer>(
  NodeCrypto.scrypt,
);

export const embrulhar = async (
  entropia: Uint8Array,
  chaveDasCopias: Uint8Array,
): Promise<EmbrulhoDaFrase> => {
  const sal = NodeCrypto.randomBytes(16);
  const nonce = NodeCrypto.randomBytes(NONCE);
  const cifra = NodeCrypto.createCipheriv(
    "aes-256-gcm",
    await scrypt(entropia, sal, 32, CUSTO),
    nonce,
  );
  cifra.setAAD(AAD);
  const corpo = Buffer.concat([cifra.update(chaveDasCopias), cifra.final()]);
  return {
    kdf: KDF_DA_FRASE,
    sal: sal.toString("base64url"),
    chave: Buffer.concat([nonce, cifra.getAuthTag(), corpo]).toString("base64url"),
  };
};

/** The copies' key, or null: another phrase, or a changed wrapper. Never says which. */
export const desembrulhar = async (
  embrulho: EmbrulhoDaFrase,
  frase: string,
): Promise<Uint8Array | null> => {
  const entropia = entropiaDaFrase(frase);
  if (entropia === null) return null;
  const dados = Buffer.from(embrulho.chave, "base64url");
  if (dados.length !== NONCE + TAG + 32) return null;
  const chave = await scrypt(entropia, Buffer.from(embrulho.sal, "base64url"), 32, CUSTO);
  try {
    const decifra = NodeCrypto.createDecipheriv("aes-256-gcm", chave, dados.subarray(0, NONCE));
    decifra.setAAD(AAD);
    decifra.setAuthTag(dados.subarray(NONCE, NONCE + TAG));
    return new Uint8Array(
      Buffer.concat([decifra.update(dados.subarray(NONCE + TAG)), decifra.final()]),
    );
  } catch {
    return null;
  }
};

/** What one machine gets to seal its own copies; it opens no other machine's. */
export const chaveDaMaquina = (chaveDasCopias: Uint8Array, impressao: string): Uint8Array =>
  new Uint8Array(
    NodeCrypto.hkdfSync(
      "sha256",
      chaveDasCopias,
      Buffer.alloc(0),
      `joca-copia-maquina-v1:${impressao}`,
      32,
    ),
  );

/** Three different positions (1 to 12), in order. */
export const posicoesAConfirmar = (): ReadonlyArray<number> => {
  const posicoes = new Set<number>();
  while (posicoes.size < 3) posicoes.add(NodeCrypto.randomInt(1, PALAVRAS_DA_FRASE + 1));
  return [...posicoes].sort((a, b) => a - b);
};
