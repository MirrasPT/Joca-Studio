// Joca Studio (ROT): avisos do JOCA no telemóvel, pelos RPC `joca.*` do servidor que tem o JOCA (o
// ambiente cuja configuração traz `jocaWorkspaceRoot`). Os comandos devolvem sucesso ou a razão da falha.
import { useAtomValue } from "@effect/atom-react";
import { Atom } from "effect/reactivity";
import {
  criarAvisosDasMaquinas,
  marcarNasMaquinas,
} from "@t3tools/client-runtime/state/joca-notificacoes";
import {
  type AtomCommand,
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
  runAtomCommand,
} from "@t3tools/client-runtime/state/runtime";
import {
  type EnvironmentId,
  type JocaNoticeDecideInput,
  type JocaNoticesMarkSeenInput,
  type JocaNoticeVoteInput,
  type JocaRoutineDelivery,
  type ScheduledTaskId,
  WS_METHODS,
} from "@t3tools/contracts";
import type * as Cause from "effect/Cause";
import { getMessages, msg } from "gt-react-native";

import { connectionAtomRuntime } from "../../connection/runtime";
import { appAtomRegistry } from "../../state/atom-registry";
import { connectedEnvironmentIdsAtom } from "../../state/presentation";
import { formatEnvironmentQueryError, useEnvironmentQuery } from "../../state/query";
import { environmentServerConfigsAtom, serverEnvironment } from "../../state/server";
import { ambienteDoJocaAtom, useAmbienteDoJocaCasa } from "../assistente/casa";
import { jocaTexto_t } from "../i18n/texto";

export const avisosAoVivo = createEnvironmentRpcSubscriptionAtomFamily(connectionAtomRuntime, {
  label: "environment-data:joca:notices:live",
  tag: WS_METHODS.jocaNoticesSubscribe,
});

/** The notices of every connected machine, in one list. */
export const avisosDeTodasAtom = criarAvisosDasMaquinas({
  configs: environmentServerConfigsAtom,
  // The home imports this module back: it is read when the list is, not when it loads.
  casa: Atom.make((get) => get(ambienteDoJocaAtom)),
  avisos: (environmentId) => avisosAoVivo({ environmentId, input: {} }),
});
export const useAvisosDeTodas = () => useAtomValue(avisosDeTodasAtom);

const decidirCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:joca:notice-decide",
  tag: WS_METHODS.jocaNoticeDecide,
});
const votarCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:joca:notice-vote",
  tag: WS_METHODS.jocaNoticeVote,
});
const vistosCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:joca:notices-mark-seen",
  tag: WS_METHODS.jocaNoticesMarkSeen,
});
const rotinasCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:joca:routines-read",
  tag: WS_METHODS.jocaRoutinesRead,
});
// JOCA-V2: para onde vão as novidades de uma rotina (escolha do dono, sem cartão).
const entregaCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:joca:routine-delivery-set",
  tag: WS_METHODS.jocaRoutineDeliverySet,
});
export const registarPushCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:joca:push-register",
  tag: WS_METHODS.jocaPushRegister,
});

// O servidor do JOCA só lê ficheiros locais pequenos: isto cobre um pedido perdido no caminho.
const CLIENT_TIMEOUT_MS = 15_000;

export type Resultado<A> =
  | { readonly _tag: "Success"; readonly value: A }
  | {
      readonly _tag: "Failure";
      readonly error: string;
      /** What the machine answered; absent when it took too long. */
      readonly cause?: Cause.Cause<unknown>;
    };

/** MOVEL-JOCA: o JOCA da casa (a máquina do cofre), não «o primeiro com JOCA». */
export function useAmbienteDoJoca(): EnvironmentId | null {
  return useAmbienteDoJocaCasa();
}

export async function correr<I, A, E>(
  command: AtomCommand<{ readonly environmentId: EnvironmentId; readonly input: I }, A, E>,
  environmentId: EnvironmentId,
  input: I,
  prazoMs = CLIENT_TIMEOUT_MS,
): Promise<Resultado<A>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => resolve("timeout"), prazoMs);
  });
  try {
    const outcome = await Promise.race([
      runAtomCommand(appAtomRegistry, command, { environmentId, input }, { reportFailure: false }),
      timedOut,
    ]);
    const m = await getMessages();
    if (outcome === "timeout") {
      return { _tag: "Failure", error: m(msg("The server took too long to answer. Try again.")) };
    }
    return outcome._tag === "Success"
      ? { _tag: "Success", value: outcome.value }
      : {
          _tag: "Failure",
          error: formatEnvironmentQueryError(outcome.cause, m),
          cause: outcome.cause,
        };
  } finally {
    clearTimeout(timer);
  }
}

/** To the machine the notice lives on, never another's: one that is off is said to be, in words. */
async function noAviso<I, A, E>(
  command: AtomCommand<{ readonly environmentId: EnvironmentId; readonly input: I }, A, E>,
  environmentId: EnvironmentId,
  input: I,
): Promise<Resultado<A>> {
  const resultado = await correr(command, environmentId, input);
  if (
    resultado._tag === "Success" ||
    appAtomRegistry.get(connectedEnvironmentIdsAtom).includes(environmentId)
  ) {
    return resultado;
  }
  return {
    _tag: "Failure",
    error: jocaTexto_t("The computer of this notice isn't connected. Try again once it is."),
  };
}

export const decidirAviso = (environmentId: EnvironmentId, input: JocaNoticeDecideInput) =>
  noAviso(decidirCommand, environmentId, input);
/** The server decides; this only hides what it would refuse. */
export const usePodeDecidirAviso = (environmentId: EnvironmentId) =>
  useAtomValue(decidirCommand.permissionAtom(environmentId));
export const votarPonto = (environmentId: EnvironmentId, input: JocaNoticeVoteInput) =>
  noAviso(votarCommand, environmentId, input);
export const marcarVistos = (environmentId: EnvironmentId, input: JocaNoticesMarkSeenInput) =>
  noAviso(vistosCommand, environmentId, input);
/** Each notice on its own machine; `casa` for one that names none. */
export const marcarVistosNasMaquinas = (
  avisos: ReadonlyArray<{ readonly id: string; readonly maquina?: string | undefined }>,
  casa: EnvironmentId | null,
) =>
  marcarNasMaquinas(avisos, async (maquina, ids) => {
    const alvo = maquina ?? casa;
    return alvo === null
      ? { _tag: "Failure", error: jocaTexto_t("No server is connected.") }
      : marcarVistos(alvo, { ids });
  });
export const lerRotinas = (environmentId: EnvironmentId) =>
  correr(rotinasCommand, environmentId, {});
// JOCA-V2
export const mudarEntrega = (
  environmentId: EnvironmentId,
  id: ScheduledTaskId,
  delivery: JocaRoutineDelivery,
) => correr(entregaCommand, environmentId, { id, delivery });
// JOCA-V2: ligar uma rotina feita é o comando das tarefas do T3, como na web.
export const ligarRotina = (environmentId: EnvironmentId, id: ScheduledTaskId) =>
  correr(serverEnvironment.setScheduledTaskEnabled, environmentId, { id, enabled: true });

export function useAvisosDoJoca(environmentId: EnvironmentId | null) {
  return useEnvironmentQuery(
    environmentId === null ? null : avisosAoVivo({ environmentId, input: {} }),
  );
}
