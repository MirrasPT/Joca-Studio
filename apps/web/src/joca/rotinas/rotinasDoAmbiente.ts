// Joca Studio — ROT-TAREFAS: o retrato das rotinas (`joca.routinesRead`) de cada ambiente, partilhado
// pelas linhas e pelo editor das Tarefas agendadas. Lê-se ao abrir a página e depois de cada mudança;
// a leitura também semeia as rotinas feitas, que aparecem como tarefas desligadas.
import type {
  EnvironmentId,
  JocaRoutineConfig,
  JocaRoutinesSnapshot,
  ScheduledTaskId,
} from "@t3tools/contracts";
import { createEnvironmentRpcCommand } from "@t3tools/client-runtime/state/runtime";
import { WS_METHODS } from "@t3tools/contracts";
import { useSyncExternalStore } from "react";

import { connectionAtomRuntime } from "../../connection/runtime";
import { correrEm, type Resultado, rotinasCommand } from "../assistente/avisos/rpc";

export interface RotinasDoAmbiente {
  readonly snapshot: JocaRoutinesSnapshot | null;
  /** A última leitura falhou (servidor sem JOCA, desligado…); a página segue sem as verificações. */
  readonly erro: string | null;
  readonly aLer: boolean;
}

const VAZIO: RotinasDoAmbiente = { snapshot: null, erro: null, aLer: false };
const lidos = new Map<EnvironmentId, RotinasDoAmbiente>();
const porReler = new Set<EnvironmentId>();
const ouvintes = new Map<EnvironmentId, Set<() => void>>();

function definir(environmentId: EnvironmentId, valor: RotinasDoAmbiente) {
  lidos.set(environmentId, valor);
  for (const ouvir of ouvintes.get(environmentId) ?? []) ouvir();
}

export async function recarregarRotinas(environmentId: EnvironmentId): Promise<void> {
  const anterior = lidos.get(environmentId) ?? VAZIO;
  // What changed after the running read left may not be in it, so another one follows.
  if (anterior.aLer) {
    porReler.add(environmentId);
    return;
  }
  definir(environmentId, { ...anterior, aLer: true });
  const resultado = await correrEm(environmentId, rotinasCommand, {});
  definir(
    environmentId,
    resultado._tag === "Success"
      ? { snapshot: resultado.value, erro: null, aLer: false }
      : { snapshot: anterior.snapshot, erro: resultado.error, aLer: false },
  );
  if (porReler.delete(environmentId)) await recarregarRotinas(environmentId);
}

export function useRotinasDoAmbiente(environmentId: EnvironmentId | null): RotinasDoAmbiente {
  const subscrever = (ouvir: () => void) => {
    if (environmentId === null) return () => {};
    const lista = ouvintes.get(environmentId) ?? new Set();
    ouvintes.set(environmentId, lista);
    lista.add(ouvir);
    const atual = lidos.get(environmentId);
    if (atual === undefined || (atual.erro !== null && !atual.aLer)) {
      void recarregarRotinas(environmentId);
    }
    return () => {
      lista.delete(ouvir);
    };
  };
  return useSyncExternalStore(subscrever, () =>
    environmentId === null ? VAZIO : (lidos.get(environmentId) ?? VAZIO),
  );
}

// JOCA: ROT-TAREFAS — a verificação, o destino, o limite e a paragem de uma tarefa, sem cartão.
const verificacaoCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:joca:scheduled-routine-set",
  tag: WS_METHODS.jocaScheduledRoutineSet,
});

export async function mudarVerificacao(
  environmentId: EnvironmentId,
  id: ScheduledTaskId,
  config: JocaRoutineConfig | null,
): Promise<Resultado<JocaRoutinesSnapshot>> {
  const resultado = await correrEm(environmentId, verificacaoCommand, { id, config });
  if (resultado._tag === "Success") {
    definir(environmentId, { snapshot: resultado.value, erro: null, aLer: false });
  }
  return resultado;
}
