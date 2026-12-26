// Joca Studio — CONEXOES: as conexões do JOCA da casa (`joca.connectionsRead` / `joca.connectionsUpdate`).
import type { SlowConnection } from "@t3tools/client-runtime/state/joca-conexoes";
import { createEnvironmentRpcCommand } from "@t3tools/client-runtime/state/runtime";
import {
  type EnvironmentId,
  type JocaConnectionsUpdateInput,
  WS_METHODS,
} from "@t3tools/contracts";

import { connectionAtomRuntime } from "../../connection/runtime";
import { correr } from "../avisos/rpc";

const lerCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:joca:connections-read",
  tag: WS_METHODS.jocaConnectionsRead,
});
const mudarCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:joca:connections-update",
  tag: WS_METHODS.jocaConnectionsUpdate,
});

export const lerConexoes = (environmentId: EnvironmentId, part: "known" | SlowConnection) =>
  correr(lerCommand, environmentId, { part });
export const mudarConexoes = (environmentId: EnvironmentId, input: JocaConnectionsUpdateInput) =>
  correr(mudarCommand, environmentId, input);
