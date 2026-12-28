// JOCA: REG — o veredito do travão como saída de um hook PreToolUse do Claude. Só "deny", que vale
// em bypassPermissions (code.claude.com/docs/en/agent-sdk/permissions e /docs/en/hooks §«PreToolUse
// decision control», verificados 2026-11-30). O que passa sai vazio: decide o modo do chat.
import type { HookCallback } from "@anthropic-ai/claude-agent-sdk";
import type { ThreadId } from "@t3tools/contracts";

import type { VereditoDoTravao } from "../tipos.ts";
import { travaoDasRegras } from "./travaoRegisto.ts";

export type SaidaDoHook =
  | Record<string, never>
  | {
      readonly hookSpecificOutput: {
        readonly hookEventName: "PreToolUse";
        readonly permissionDecision: "deny";
        readonly permissionDecisionReason: string;
      };
    };

export const saidaDoHook = (veredito: VereditoDoTravao): SaidaDoHook =>
  veredito._tag === "Permitir"
    ? {}
    : {
        hookSpecificOutput: {
          hookEventName: "PreToolUse",
          permissionDecision: "deny",
          permissionDecisionReason: veredito.motivo,
        },
      };

/**
 * The PreToolUse hook for a thread, or none while the server has no rules registered. The vault is
 * not reached from here, so a failure of the rules lets the call run.
 */
export const hookDasRegrasDoJoca = (threadId: ThreadId): HookCallback | undefined => {
  const travao = travaoDasRegras();
  if (travao === undefined) return undefined;
  return async (input) =>
    input.hook_event_name === "PreToolUse"
      ? saidaDoHook(
          await travao.decidir({
            threadId,
            superficie: "claude",
            ferramenta: input.tool_name,
            argumentos: input.tool_input,
          }),
        )
      : {};
};
