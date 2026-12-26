import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";

import { EnvironmentAuthorizationError } from "./auth.ts";
import {
  JocaVirtualComputerInput,
  JocaVirtualError,
  JocaVirtualInputInput,
  JocaVirtualScreen,
  JocaVirtualScreenInput,
  JocaVirtualSessionInput,
  JocaVirtualSharesInput,
  JocaVirtualStatus,
} from "./jocaVirtual.ts";

export const methods = {
  jocaVirtualStatus: "joca.virtualStatus",
  jocaVirtualComputer: "joca.virtualComputer",
  jocaVirtualShares: "joca.virtualShares",
  jocaVirtualSession: "joca.virtualSession",
  jocaVirtualScreen: "joca.virtualScreen",
  jocaVirtualInput: "joca.virtualInput",
} as const;

const error = Schema.Union([JocaVirtualError, EnvironmentAuthorizationError]);

export const rpcs = [
  Rpc.make(methods.jocaVirtualStatus, {
    payload: Schema.Struct({}),
    success: JocaVirtualStatus,
    error,
  }),
  Rpc.make(methods.jocaVirtualComputer, {
    payload: JocaVirtualComputerInput,
    success: JocaVirtualStatus,
    error,
  }),
  Rpc.make(methods.jocaVirtualShares, {
    payload: JocaVirtualSharesInput,
    success: JocaVirtualStatus,
    error,
  }),
  Rpc.make(methods.jocaVirtualSession, {
    payload: JocaVirtualSessionInput,
    success: JocaVirtualStatus,
    error,
  }),
  Rpc.make(methods.jocaVirtualScreen, {
    payload: JocaVirtualScreenInput,
    success: JocaVirtualScreen,
    error,
  }),
  Rpc.make(methods.jocaVirtualInput, {
    payload: JocaVirtualInputInput,
    success: Schema.Struct({}),
    error,
  }),
] as const;
