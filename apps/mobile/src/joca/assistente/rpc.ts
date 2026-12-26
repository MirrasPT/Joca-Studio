// An assistant's instructions and preferences (`joca.officeRead` / `joca.officeWrite`), over the
// app's own connection to the machine it lives on.
import { createEnvironmentRpcCommand } from "@t3tools/client-runtime/state/runtime";
import {
  type AssistantId,
  type EnvironmentId,
  type JocaOfficeWriteInput,
  WS_METHODS,
} from "@t3tools/contracts";

import { connectionAtomRuntime } from "../../connection/runtime";
import { correr } from "../avisos/rpc";

const lerEscritorioCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:joca:office-read",
  tag: WS_METHODS.jocaOfficeRead,
});
const gravarEscritorioCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:joca:office-write",
  tag: WS_METHODS.jocaOfficeWrite,
});

export const lerEscritorio = (environmentId: EnvironmentId, assistantId?: AssistantId) =>
  correr(lerEscritorioCommand, environmentId, assistantId === undefined ? {} : { assistantId });
export const gravarEscritorio = (
  environmentId: EnvironmentId,
  input: Pick<JocaOfficeWriteInput, "name" | "content">,
  assistantId?: AssistantId,
) =>
  correr(
    gravarEscritorioCommand,
    environmentId,
    assistantId === undefined ? input : { ...input, assistantId },
  );
