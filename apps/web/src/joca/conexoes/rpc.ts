// Joca Studio — CONEXOES: `joca.connections*` no servidor deste computador, onde os agentes correm.
import {
  type JocaConnectionLoginFinishInput,
  type JocaConnectionLoginInput,
  type JocaConnectionTryInput,
  type JocaConnectionsUpdateInput,
  WS_METHODS,
} from "@t3tools/contracts";
import type { SlowConnection } from "@t3tools/client-runtime/state/joca-conexoes";
import { createEnvironmentRpcCommand } from "@t3tools/client-runtime/state/runtime";

import { connectionAtomRuntime } from "../../connection/runtime";
import { correrAqui } from "../assistente/avisos/rpc";

const lerCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:joca:connections-read",
  tag: WS_METHODS.jocaConnectionsRead,
});
const mudarCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:joca:connections-update",
  tag: WS_METHODS.jocaConnectionsUpdate,
});
const loginCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:joca:connection-login",
  tag: WS_METHODS.jocaConnectionLogin,
});

export const lerConexoes = (part: "known" | SlowConnection) => correrAqui(lerCommand, { part });
export const mudarConexoes = (input: JocaConnectionsUpdateInput) => correrAqui(mudarCommand, input);
const tentarCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:joca:connection-try",
  tag: WS_METHODS.jocaConnectionTry,
});

export const tentarLigacao = (input: JocaConnectionTryInput) => correrAqui(tentarCommand, input);
export const abrirLogin = (input: JocaConnectionLoginInput) => correrAqui(loginCommand, input);
const acabarLoginCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:joca:connection-login-finish",
  tag: WS_METHODS.jocaConnectionLoginFinish,
});
export const acabarLogin = (input: JocaConnectionLoginFinishInput) =>
  correrAqui(acabarLoginCommand, input);
