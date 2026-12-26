import {
  type AssistantId,
  type EnvironmentId,
  type JocaOfficeWriteInput,
  WS_METHODS,
} from "@t3tools/contracts";
import { createEnvironmentRpcCommand } from "@t3tools/client-runtime/state/runtime";

import { connectionAtomRuntime } from "../../connection/runtime";
import { correr, correrEm } from "./avisos/rpc";

/** Left out where a screen means the assistant from before there were several, on its own machine. */
export interface AlvoDoAssistente {
  readonly environmentId: EnvironmentId;
  readonly assistantId: AssistantId;
}

const lerCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:joca:office-read",
  tag: WS_METHODS.jocaOfficeRead,
});
const gravarCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:joca:office-write",
  tag: WS_METHODS.jocaOfficeWrite,
});

export const lerEscritorio = (alvo?: AlvoDoAssistente) =>
  alvo === undefined
    ? correr(lerCommand, {})
    : correrEm(alvo.environmentId, lerCommand, { assistantId: alvo.assistantId });
export const gravarEscritorio = (
  input: Pick<JocaOfficeWriteInput, "name" | "content" | "readUpdatedAt" | "readRevision">,
  alvo?: AlvoDoAssistente,
) =>
  alvo === undefined
    ? correr(gravarCommand, input)
    : correrEm(alvo.environmentId, gravarCommand, { ...input, assistantId: alvo.assistantId });
