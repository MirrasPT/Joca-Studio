// JOCA: COFRE-SRV — chaves de aparelho para os testes do cofre (assinaturas ES256 reais).
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Test keys and signatures.
import * as NodeCrypto from "node:crypto";

import type { P256PublicJwk } from "@t3tools/contracts";

import type { SeccaoDeCopia } from "../copias/seccoes.ts";

export const parDeTeste = () => {
  const { privateKey, publicKey } = NodeCrypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = publicKey.export({ format: "jwk" });
  return {
    jwk: { kty: "EC", crv: "P-256", x: jwk.x!, y: jwk.y! } satisfies P256PublicJwk,
    assinar: (texto: string, dsaEncoding: "ieee-p1363" | "der" = "ieee-p1363") =>
      NodeCrypto.sign("sha256", Buffer.from(texto, "utf8"), {
        key: privateKey,
        dsaEncoding,
      }).toString("base64url"),
  };
};

export const chaveDeTeste = (): Uint8Array => new Uint8Array(NodeCrypto.randomBytes(32));

export const CARTAO_DE_TESTE = {
  label: "Pessoal",
  holder: "MARIA TESTE QUALQUER",
  number: "4242 4242 4242 4242",
  expMonth: "8",
  expYear: "2029",
  cvc: "987",
} as const;

/** What must never appear in anything the model, a client, a notice or the log sees. */
export const SEGREDOS_DE_TESTE = [
  "4242424242424242",
  "4242 4242",
  "MARIA TESTE",
  "987",
  "Hunter2-Teste",
] as const;

/** Ids are random UUIDs that may hold "987" by chance; saved data never has that shape. */
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
export const semIds = (texto: string): string => texto.replace(UUID, "<id>");

/** Three digits also turn up inside random ids and ciphertext: the CVC only counts on its own. */
export const mostraSegredo = (texto: string, segredo: string): boolean =>
  segredo === CARTAO_DE_TESTE.cvc
    ? /["'`\s:=]987["'`\s,;.}]/.test(` ${texto} `)
    : texto.includes(segredo);

/** For a mocked vault: it has nothing to back up. */
export const SECCAO_VAZIA: SeccaoDeCopia = {
  id: "cofre",
  versao: 1,
  soEmMemoria: true,
  medir: async () => null,
  exportar: async () => null,
  verificar: () => Promise.reject(new Error("not used")),
};
