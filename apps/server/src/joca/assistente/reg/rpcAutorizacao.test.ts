// JOCA: REG — the agent must not change its own rules or spending limits: only Settings may.
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthSettingsWriteScope,
  CLIENT_GUARDED_RPC_SCOPES,
  clientRpcRequiredScopes,
  WS_METHODS,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { requiredScopeForRpcMethod } from "../../../auth/RpcAuthorization.ts";

describe("REG RPC authorization", () => {
  it("needs settings:write to change the rules or the spending limits, on both sides", () => {
    for (const method of [WS_METHODS.jocaRulesUpdate, WS_METHODS.jocaSpendLimitsSet]) {
      expect(requiredScopeForRpcMethod(method)).toBe(AuthSettingsWriteScope);
      expect(CLIENT_GUARDED_RPC_SCOPES[method]).toBe(AuthSettingsWriteScope);
      expect(clientRpcRequiredScopes(method, undefined)).toEqual([AuthSettingsWriteScope]);
    }
  });

  it("reads with orchestration:read and stops with orchestration:operate", () => {
    for (const method of [
      WS_METHODS.jocaActivitySubscribe,
      WS_METHODS.jocaActivityHistory,
      WS_METHODS.jocaRulesRead,
      WS_METHODS.jocaSpendLimitsRead,
      WS_METHODS.jocaRoutineSpendRead,
    ]) {
      expect(requiredScopeForRpcMethod(method)).toBe(AuthOrchestrationReadScope);
    }
    expect(requiredScopeForRpcMethod(WS_METHODS.jocaActivityStop)).toBe(
      AuthOrchestrationOperateScope,
    );
    expect(CLIENT_GUARDED_RPC_SCOPES[WS_METHODS.jocaActivityStop]).toBe(
      AuthOrchestrationOperateScope,
    );
  });
});
