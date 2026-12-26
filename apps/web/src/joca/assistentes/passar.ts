// Joca Studio — passar um assistente para outro computador e trazê-lo de uma cópia: os pedidos da web.
import { JOCA_BACKUP_TIMEOUT_MS } from "@t3tools/client-runtime/state/joca-cofre-comandos";
import { createJocaTransferCommands } from "@t3tools/client-runtime/state/joca-passar";
import type { AssistantId, EnvironmentId, JocaAssistantLeftOut } from "@t3tools/contracts";
import { useGT } from "gt-react";

import { toastManager } from "../../components/ui/toast";
import { connectionAtomRuntime } from "../../connection/runtime";
import { correrAqui, correrEm } from "../assistente/avisos/rpc";

const comandos = createJocaTransferCommands(connectionAtomRuntime);

/** A whole assistant goes or comes: as long as the disk or the link needs. */
export const sair = (
  environmentId: EnvironmentId,
  input: { assistantId: AssistantId; toMachine: string; toEnvironmentId: EnvironmentId },
) => correrEm(environmentId, comandos.leave, input, JOCA_BACKUP_TIMEOUT_MS);
export const pararAsRotinas = (
  environmentId: EnvironmentId,
  input: { assistantId: AssistantId; toMachine: string; toEnvironmentId: EnvironmentId },
) => correrEm(environmentId, comandos.routinesStop, input);
export const receber = (environmentId: EnvironmentId, pacote: string) =>
  correrEm(environmentId, comandos.receive, { package: pacote }, JOCA_BACKUP_TIMEOUT_MS);
export const lerPassagem = (environmentId: EnvironmentId, assistantId: AssistantId) =>
  correrEm(environmentId, comandos.moveRead, { assistantId });
export const ligarAsRotinas = (environmentId: EnvironmentId, assistantId: AssistantId) =>
  correrEm(environmentId, comandos.routinesStart, { assistantId });

export const assistentesNaCopia = (requestId: string) =>
  correrAqui(comandos.inBackup, { requestId }, JOCA_BACKUP_TIMEOUT_MS);
export const trazerDaCopia = (requestId: string, assistantId: AssistantId) =>
  correrAqui(comandos.fromBackup, { requestId, assistantId }, JOCA_BACKUP_TIMEOUT_MS);

export function useTextoDoQueFicou() {
  const gt = useGT();
  return (leftOut: JocaAssistantLeftOut) =>
    leftOut === "chat"
      ? gt`The chat couldn't be read, so it stayed behind.`
      : gt`Messages that couldn't be read and stayed behind: ${{ count: leftOut }}.`;
}

/** Says what of the conversation stayed behind, or that it is not known whether something did. */
export function useAvisoDoQueFicou() {
  const gt = useGT();
  const textoDoQueFicou = useTextoDoQueFicou();
  return (leftOut: JocaAssistantLeftOut | undefined, chatUnconfirmed?: boolean) => {
    if (chatUnconfirmed) {
      toastManager.add({
        type: "warning",
        timeout: 0,
        title: gt`I couldn't confirm that the whole chat arrived.`,
      });
    }
    if (leftOut === undefined) return;
    toastManager.add({
      type: "warning",
      // Said only once, so it waits to be closed.
      timeout: 0,
      title: gt`Part of the chat stayed behind`,
      description: textoDoQueFicou(leftOut),
    });
  };
}
