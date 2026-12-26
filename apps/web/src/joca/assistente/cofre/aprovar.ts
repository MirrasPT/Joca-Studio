// Joca Studio — COFRE-SRV: aprovar no computador. O processo principal pede Touch ID / Windows Hello e só
// depois assina o desafio que o servidor escreveu; sem biometria não há assinatura e o servidor recusa.
import type { JocaApprovalProof } from "@t3tools/contracts";
import { getMessages, msg } from "gt-react";

import { type PonteDeAprovacao, ponteDeAprovacao } from "../../cofre/ponte";

export type ResultadoDaAprovacao =
  | { readonly ok: true; readonly proof: JocaApprovalProof }
  | { readonly ok: false; readonly error: string };

export async function aprovarNoComputador(
  challenge: string,
  ponte: PonteDeAprovacao | undefined = ponteDeAprovacao(),
): Promise<ResultadoDaAprovacao> {
  if (ponte === undefined) {
    return {
      ok: false,
      error: (await getMessages())(msg("Approve in the desktop app or on the phone.")),
    };
  }
  try {
    const { deviceId, signature } = await ponte.signJocaApproval({ challenge });
    return { ok: true, proof: { deviceId, signature } };
  } catch (error) {
    // A ponte só põe aqui o motivo (cancelado, sem biometria); nunca o desafio nem a chave.
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}
