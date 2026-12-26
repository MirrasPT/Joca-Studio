// Joca Studio — passar um assistente para outro computador e trazê-lo de uma cópia: os pedidos do telemóvel.
import { JOCA_BACKUP_TIMEOUT_MS } from "@t3tools/client-runtime/state/joca-cofre-comandos";
import { createJocaTransferCommands } from "@t3tools/client-runtime/state/joca-passar";
import type { AssistantId, EnvironmentId, JocaAssistantLeftOut } from "@t3tools/contracts";
import { useGT } from "gt-react-native";

import { connectionAtomRuntime } from "../../connection/runtime";
import { correr } from "../avisos/rpc";

export const comandosDePassar = createJocaTransferCommands(connectionAtomRuntime);

/** A whole assistant goes or comes: as long as the disk or the link needs. */
export const sair = (
  environmentId: EnvironmentId,
  input: { assistantId: AssistantId; toMachine: string; toEnvironmentId: EnvironmentId },
) => correr(comandosDePassar.leave, environmentId, input, JOCA_BACKUP_TIMEOUT_MS);
export const pararAsRotinas = (
  environmentId: EnvironmentId,
  input: { assistantId: AssistantId; toMachine: string; toEnvironmentId: EnvironmentId },
) => correr(comandosDePassar.routinesStop, environmentId, input);
export const receber = (environmentId: EnvironmentId, pacote: string) =>
  correr(comandosDePassar.receive, environmentId, { package: pacote }, JOCA_BACKUP_TIMEOUT_MS);
export const lerPassagem = (environmentId: EnvironmentId, assistantId: AssistantId) =>
  correr(comandosDePassar.moveRead, environmentId, { assistantId });
export const ligarAsRotinas = (environmentId: EnvironmentId, assistantId: AssistantId) =>
  correr(comandosDePassar.routinesStart, environmentId, { assistantId });
export const assistentesNaCopia = (environmentId: EnvironmentId, requestId: string) =>
  correr(comandosDePassar.inBackup, environmentId, { requestId }, JOCA_BACKUP_TIMEOUT_MS);
export const trazerDaCopia = (
  environmentId: EnvironmentId,
  requestId: string,
  assistantId: AssistantId,
) =>
  correr(
    comandosDePassar.fromBackup,
    environmentId,
    { requestId, assistantId },
    JOCA_BACKUP_TIMEOUT_MS,
  );

/** What to say when something of the conversation stayed behind, or may have; null when all of it came. */
export function useOQueFicou() {
  const gt = useGT();
  return (leftOut: JocaAssistantLeftOut | undefined, chatUnconfirmed?: boolean) => {
    const ditos = [
      chatUnconfirmed ? gt`I couldn't confirm that the whole chat arrived.` : null,
      leftOut === undefined
        ? null
        : leftOut === "chat"
          ? gt`The chat couldn't be read, so it stayed behind.`
          : gt`Messages that couldn't be read and stayed behind: ${{ count: leftOut }}.`,
    ].filter((dito) => dito !== null);
    return ditos.length === 0 ? null : ditos.join("\n\n");
  };
}
