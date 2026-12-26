// Joca Studio — mudar de casa, mostrar um valor, criar a frase e repor por cima pedem o dono: este telemóvel
// assina o pedido depois da impressão digital, com a mesma chave com que aprova pagamentos.
import { withOwnerProof } from "@t3tools/client-runtime/state/joca-cofre";
import type { EnvironmentId, JocaVaultProof, JocaVaultProofAction } from "@t3tools/contracts";

import type { Resultado } from "../avisos/rpc";
import { assinarAprovacao } from "./aprovador";
import { pedirProva } from "./rpc";

export const comProva = <A>(
  environmentId: EnvironmentId,
  action: JocaVaultProofAction,
  target: string,
  run: (proof: JocaVaultProof) => Promise<Resultado<A>>,
) =>
  withOwnerProof({
    action,
    target,
    challenge: (input) => pedirProva(environmentId, input),
    sign: (challenge) => assinarAprovacao(environmentId, challenge),
    run,
  });
