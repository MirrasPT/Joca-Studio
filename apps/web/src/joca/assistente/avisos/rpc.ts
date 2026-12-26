// Joca Studio — ROT: avisos e rotinas do JOCA (RPC `joca.notice*`, `joca.routinesRead`, `joca.credentialRemove`)
// no servidor da casa (MOVEL-JOCA). Ligar, desligar, apagar e «Correr agora» são os comandos das tarefas do T3.
import { useAtomValue } from "@effect/atom-react";
import { Atom } from "effect/reactivity";
import {
  criarAvisosDasMaquinas,
  marcarNasMaquinas,
} from "@t3tools/client-runtime/state/joca-notificacoes";
import {
  type EnvironmentId,
  type JocaCredentialRemoveInput,
  type JocaNoticeDecideInput,
  type JocaNoticeVoteInput,
  type JocaRoutineDelivery,
  type ScheduledTaskId,
  WS_METHODS,
} from "@t3tools/contracts";
import {
  type AtomCommand,
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
  runAtomCommand,
} from "@t3tools/client-runtime/state/runtime";
import * as Cause from "effect/Cause";
import { getMessages, msg, useMessages } from "gt-react";

import { toastManager } from "../../../components/ui/toast";
import { connectionAtomRuntime } from "../../../connection/runtime";
import { appAtomRegistry } from "../../../rpc/atomRegistry";
import { environmentSummaries } from "../../../state/presentation";
import { localEnvironmentIdAtom } from "../../../state/primaryEnvironment";
import { formatEnvironmentQueryError, useEnvironmentQuery } from "../../../state/query";
import { environmentServerConfigsAtom, serverEnvironment } from "../../../state/server";
import { ambienteDoJocaAtom, casaDoJocaAtom, textoFora } from "../casa";
import { textoDoEcra } from "~/joca/i18n/texto";

/** Uma subscrição por janela: a família partilha o átomo de cada ambiente. */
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
export const rotinasCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:joca:routines-read",
  tag: WS_METHODS.jocaRoutinesRead,
});
const esquecerCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:joca:credential-remove",
  tag: WS_METHODS.jocaCredentialRemove,
});
// JOCA-V2: para onde vão as novidades de uma rotina (escolha do dono, sem cartão).
const entregaCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:joca:routine-delivery-set",
  tag: WS_METHODS.jocaRoutineDeliverySet,
});

// JOCA: ROT-TAREFAS — uma tarefa agendada cujo resultado o JOCA lê e conta ao dono.
export const relatorioAoJocaCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:joca:scheduled-report-set",
  tag: WS_METHODS.jocaScheduledReportSet,
});

// Ficheiros locais pequenos do outro lado: isto cobre um pedido perdido no caminho.
const CLIENT_TIMEOUT_MS = 15_000;

export type Resultado<A> =
  | { readonly _tag: "Success"; readonly value: A }
  | { readonly _tag: "Failure"; readonly error: string; readonly cause?: Cause.Cause<unknown> };

type Comando<I, A, E> = AtomCommand<
  { readonly environmentId: EnvironmentId; readonly input: I },
  A,
  E
>;

/** No JOCA da casa (a máquina do cofre), pela ligação de cliente que a app já tem a essa máquina. */
export async function correr<I, A, E>(command: Comando<I, A, E>, input: I): Promise<Resultado<A>> {
  const m = await getMessages();
  const environmentId = appAtomRegistry.get(ambienteDoJocaAtom);
  if (environmentId === null) {
    const casa = appAtomRegistry.get(casaDoJocaAtom);
    return {
      _tag: "Failure",
      error: casa.tipo === "fora" ? textoFora(casa.host, m) : m(msg("No server is connected.")),
    };
  }
  return correrEm(environmentId, command, input);
}

/** No servidor deste computador: o que é da máquina e não do JOCA (o cofre dela, os cartões). */
export async function correrAqui<I, A, E>(
  command: Comando<I, A, E>,
  input: I,
  prazoMs?: number,
): Promise<Resultado<A>> {
  const environmentId = appAtomRegistry.get(localEnvironmentIdAtom);
  const m = await getMessages();
  if (environmentId === null) return { _tag: "Failure", error: m(msg("No server is connected.")) };
  return correrEm(environmentId, command, input, prazoMs);
}

export async function correrEm<I, A, E>(
  environmentId: EnvironmentId,
  command: Comando<I, A, E>,
  input: I,
  prazoMs = CLIENT_TIMEOUT_MS,
): Promise<Resultado<A>> {
  const m = await getMessages();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => resolve("timeout"), prazoMs);
  });
  try {
    const outcome = await Promise.race([
      runAtomCommand(appAtomRegistry, command, { environmentId, input }, { reportFailure: false }),
      timedOut,
    ]);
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

/**
 * On the machine the notice lives on, and never another's: one that is off is said to be. Without a
 * machine, as in a notice from before they named one, on the home.
 */
export async function correrNaMaquina<I, A, E>(
  maquina: EnvironmentId | undefined,
  command: Comando<I, A, E>,
  input: I,
): Promise<Resultado<A>> {
  if (maquina === undefined) return correr(command, input);
  const resultado = await correrEm(maquina, command, input);
  if (
    resultado._tag === "Success" ||
    appAtomRegistry.get(environmentSummaries.connectedEnvironmentIdsAtom).includes(maquina)
  ) {
    return resultado;
  }
  const m = await getMessages();
  return {
    _tag: "Failure",
    error: m(msg("The computer of this notice isn't connected. Try again once it is.")),
  };
}

export const decidirAviso = (input: JocaNoticeDecideInput, maquina: EnvironmentId | undefined) =>
  correrNaMaquina(maquina, decidirCommand, input);
/** Num servidor que não é o da casa do JOCA: o aviso é do chat que lá corre. */
export const decidirAvisoEm = (environmentId: EnvironmentId, input: JocaNoticeDecideInput) =>
  correrEm(environmentId, decidirCommand, input);
/** The server decides; this only hides what it would refuse. */
export const usePodeDecidirAviso = (environmentId: EnvironmentId) =>
  useAtomValue(decidirCommand.permissionAtom(environmentId));
/** The notices of one machine, for the chats that run there. */
export const useAvisosDaMaquina = (environmentId: EnvironmentId) =>
  useEnvironmentQuery(avisosAoVivo({ environmentId, input: {} }), useMessages()).data;
export const votarPonto = (input: JocaNoticeVoteInput, maquina: EnvironmentId | undefined) =>
  correrNaMaquina(maquina, votarCommand, input);
/** Each notice on its own machine; a failure names the ones that stayed. */
export const marcarVistos = (
  avisos: ReadonlyArray<{ readonly id: string; readonly maquina?: string | undefined }>,
) => marcarNasMaquinas(avisos, (maquina, ids) => correrNaMaquina(maquina, vistosCommand, { ids }));
export const lerRotinas = () => correr(rotinasCommand, {});
export const esquecerCredencial = (input: JocaCredentialRemoveInput) =>
  correr(esquecerCommand, input);
export const mudarEntrega = (id: ScheduledTaskId, delivery: JocaRoutineDelivery) =>
  correr(entregaCommand, { id, delivery });
export const ligarRotina = (id: ScheduledTaskId, enabled: boolean) =>
  correr(serverEnvironment.setScheduledTaskEnabled, { id, enabled });
export const correrRotinaAgora = (id: ScheduledTaskId) =>
  correr(serverEnvironment.runScheduledTaskNow, { id });
export const apagarRotina = (id: ScheduledTaskId) =>
  correr(serverEnvironment.deleteScheduledTask, { id });

/** Lei 1: uma falha chega ao dono com a razão. Devolve se correu bem. */
export function avisarSeFalhou(titulo: string, resultado: Resultado<unknown>): boolean {
  if (resultado._tag === "Success") return true;
  toastManager.add({ type: "error", title: titulo, description: textoDoEcra(resultado.error) });
  return false;
}

/** Every machine's notices, live; the error and retry are the home machine's. */
export function useAvisosDoJoca() {
  const environmentId = useAtomValue(ambienteDoJocaAtom);
  const casa = useEnvironmentQuery(
    environmentId === null ? null : avisosAoVivo({ environmentId, input: {} }),
    useMessages(),
  );
  return { ...casa, data: useAtomValue(avisosDeTodasAtom) };
}
