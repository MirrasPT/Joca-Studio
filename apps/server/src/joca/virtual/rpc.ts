import {
  type JocaVirtualComputerInput,
  type JocaVirtualInputInput,
  type JocaVirtualScreenInput,
  type JocaVirtualSessionInput,
  type JocaVirtualSharesInput,
  WS_METHODS,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import * as JocaVirtual from "./JocaVirtual.ts";

export const services = JocaVirtual.layer;

export const handlers = Effect.gen(function* () {
  const computer = yield* JocaVirtual.JocaVirtual;
  return {
    [WS_METHODS.jocaVirtualStatus]: (_input: {}) => computer.status,
    [WS_METHODS.jocaVirtualComputer]: (input: JocaVirtualComputerInput) =>
      computer.computer(input.action),
    [WS_METHODS.jocaVirtualShares]: (input: JocaVirtualSharesInput) =>
      computer.setShares(input.shares),
    [WS_METHODS.jocaVirtualSession]: (input: JocaVirtualSessionInput) =>
      computer.session(input.assistantId, input.action),
    [WS_METHODS.jocaVirtualScreen]: (input: JocaVirtualScreenInput) =>
      computer.screenshot(input.assistantId),
    [WS_METHODS.jocaVirtualInput]: (input: JocaVirtualInputInput) =>
      computer.act(input.assistantId, input.action).pipe(Effect.as({})),
  };
});
