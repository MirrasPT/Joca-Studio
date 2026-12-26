// Joca Studio — a prova de que é o dono: um desafio de uso único, para uma ação e um alvo, que um
// aparelho autorizado assina depois da biometria (o mesmo formato dos pagamentos, `aprovacao.ts`).
import {
  type JocaVaultChallenge,
  JocaVaultError,
  type JocaVaultProof,
  type JocaVaultProofAction,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Synchronous challenge ids.
import * as NodeCrypto from "node:crypto";

import { desafio, novoNonce, verificarAssinatura } from "./aprovacao.ts";
import type { AprovadorConhecido } from "./tipos.ts";

const EXPIRA_MS = 5 * 60 * 1000;
const MAX_ABERTOS = 50;

interface Aberto {
  readonly acao: JocaVaultProofAction;
  readonly alvo: string;
  readonly texto: string;
  readonly expiraEm: number;
}

export const fazerProvas = (aprovadores: () => ReadonlyArray<AprovadorConhecido>) => {
  const abertos = new Map<string, Aberto>();

  const pedir = Effect.fn("JocaCofre.pedirProva")(function* (input: {
    readonly acao: JocaVaultProofAction;
    readonly alvo: string;
    /** Shown with the biometrics (pt-PT); never a value from the vault. */
    readonly resumo: string;
  }) {
    if (aprovadores().length === 0) {
      return yield* new JocaVaultError({
        reason: "biometric",
        detail: "No device here can confirm it is you. Use the desktop app or an authorised phone.",
      });
    }
    const agora = yield* Clock.currentTimeMillis;
    for (const [id, aberto] of abertos) if (aberto.expiraEm <= agora) abertos.delete(id);
    if (abertos.size >= MAX_ABERTOS) abertos.delete(abertos.keys().next().value!);
    const challengeId = NodeCrypto.randomUUID();
    const texto = desafio({
      tipo: "cofre",
      id: challengeId,
      resumo: input.resumo,
      nonce: novoNonce(),
    });
    const expiraEm = agora + EXPIRA_MS;
    abertos.set(challengeId, { acao: input.acao, alvo: input.alvo, texto, expiraEm });
    return {
      challengeId,
      challenge: texto,
      expiresAt: DateTime.formatIso(DateTime.makeUnsafe(expiraEm)),
    } satisfies JocaVaultChallenge;
  });

  /** Spends the challenge, right or wrong. */
  const exigir = Effect.fn("JocaCofre.exigirProva")(function* (
    prova: JocaVaultProof | undefined,
    acao: JocaVaultProofAction,
    alvo: string,
  ) {
    const agora = yield* Clock.currentTimeMillis;
    const aberto = prova === undefined ? undefined : abertos.get(prova.challengeId);
    if (prova !== undefined) abertos.delete(prova.challengeId);
    const aparelho = aprovadores().find((candidato) => candidato.id === prova?.deviceId);
    if (
      prova === undefined ||
      aberto === undefined ||
      aparelho === undefined ||
      aberto.expiraEm <= agora ||
      aberto.acao !== acao ||
      aberto.alvo !== alvo ||
      !verificarAssinatura(aparelho.publicKeyJwk, aberto.texto, prova.signature)
    ) {
      return yield* new JocaVaultError({
        reason: "biometric",
        detail: "Confirm it is you with this device's biometrics and try again.",
      });
    }
  });

  return { pedir, exigir };
};
