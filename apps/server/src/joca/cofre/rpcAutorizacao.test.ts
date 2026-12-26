// JOCA: COFRE-SRV — the agent must not choose the vault machine nor change cards or devices.
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthSettingsWriteScope,
  CLIENT_GUARDED_RPC_SCOPES,
  clientRpcRequiredScopes,
  WS_METHODS,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { requiredScopeForRpcMethod } from "../../auth/RpcAuthorization.ts";

describe("COFRE-SRV RPC authorization", () => {
  it("needs settings:write for the vault machine, the cards and removing a device", () => {
    for (const method of [
      WS_METHODS.jocaVaultHostSet,
      WS_METHODS.jocaVaultCardAdd,
      WS_METHODS.jocaVaultCardUpdate,
      WS_METHODS.jocaVaultCardRemove,
      WS_METHODS.jocaApproverRemove,
    ]) {
      expect(requiredScopeForRpcMethod(method)).toBe(AuthSettingsWriteScope);
      expect(CLIENT_GUARDED_RPC_SCOPES[method]).toBe(AuthSettingsWriteScope);
      expect(clientRpcRequiredScopes(method, undefined)).toEqual([AuthSettingsWriteScope]);
    }
  });

  it("reads with orchestration:read and decides with orchestration:operate", () => {
    for (const method of [
      WS_METHODS.jocaVaultStatus,
      WS_METHODS.jocaVaultCardsList,
      WS_METHODS.jocaPaymentRead,
      WS_METHODS.jocaApproverRead,
    ]) {
      expect(requiredScopeForRpcMethod(method)).toBe(AuthOrchestrationReadScope);
    }
    for (const method of [
      WS_METHODS.jocaPaymentDecide,
      WS_METHODS.jocaApproverEnroll,
      WS_METHODS.jocaApproverDecide,
    ]) {
      expect(requiredScopeForRpcMethod(method)).toBe(AuthOrchestrationOperateScope);
      expect(CLIENT_GUARDED_RPC_SCOPES[method]).toBe(AuthOrchestrationOperateScope);
    }
  });
});
