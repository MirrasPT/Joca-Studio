// JOCA: REG — o veredito do travão como saída de um hook PreToolUse do Claude. Só "deny", que vale
// em bypassPermissions (code.claude.com/docs/en/agent-sdk/permissions e /docs/en/hooks §«PreToolUse
// decision control», verificados 2026-11-30); "ask" não está documentado em acesso total. "allow" só
// quando o dono acabou de aprovar esta chamada: sem ele, um fio que pede tudo perguntava outra vez.
import type { HookCallback } from "@anthropic-ai/claude-agent-sdk";
import type { ThreadId } from "@t3tools/contracts";

import { podeSerSoLeitura } from "../../../permissoes/classificar.ts";
import type { VereditoDoTravao } from "../tipos.ts";
import { recusaSeFalhar } from "./semFalhas.ts";
import { travaoDasRegras } from "./travaoRegisto.ts";

export type SaidaDoHook =
  | Record<string, never>
  | {
      readonly hookSpecificOutput: {
        readonly hookEventName: "PreToolUse";
        readonly permissionDecision: "deny" | "allow";
        readonly permissionDecisionReason?: string;
      };
    };

export const saidaDoHook = (veredito: VereditoDoTravao): SaidaDoHook =>
  veredito._tag === "Permitir"
    ? veredito.aprovada === true
      ? { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "allow" } }
      : {}
    : {
        hookSpecificOutput: {
          hookEventName: "PreToolUse",
          permissionDecision: "deny",
          permissionDecisionReason: veredito.motivo,
        },
      };

/**
 * The PreToolUse hook for a thread, or none while the server has no rules registered. The calls of
 * its subagents that have not ended are kept in `deSubagentes`, each with who made it.
 */
export const hookDasRegrasDoJoca = (
  threadId: ThreadId,
  deSubagentes: Map<string, string>,
  declaraSoLeitura?: (ferramenta: string) => Promise<boolean>,
): HookCallback | undefined => {
  const travao = travaoDasRegras();
  if (travao === undefined) return undefined;
  return recusaSeFalhar(async (input) => {
    if (input.hook_event_name !== "PreToolUse") return {};
    if (input.agent_id !== undefined) deSubagentes.set(input.tool_use_id, input.agent_id);
    const nome = /^mcp__.+?__(.+)$/u.exec(input.tool_name)?.[1];
    // Asked only where the answer counts: the others are never kept for good.
    const declaradaSoLeitura =
      nome !== undefined &&
      declaraSoLeitura !== undefined &&
      podeSerSoLeitura(nome) &&
      (await declaraSoLeitura(input.tool_name));
    return travao
      .decidir({
        threadId,
        superficie: "claude",
        ferramenta: input.tool_name,
        argumentos: input.tool_input,
        ...(input.cwd ? { pasta: input.cwd } : {}),
        // Only of these does Claude tell when they end (`onPostToolUse` in ClaudeAdapter.ts).
        ...(/^(?:Bash|PowerShell|Write|Edit|MultiEdit|NotebookEdit)$/u.test(input.tool_name)
          ? { chamada: input.tool_use_id }
          : {}),
        ...(input.agent_id === undefined ? {} : { deSubagente: input.agent_id }),
        ...(declaradaSoLeitura ? { declaradaSoLeitura } : {}),
      })
      .then(saidaDoHook);
  });
};

/**
 * After a call: what it was let through for ends with it, however it ended; and what a browser of
 * another MCP server showed is kept, so a click in it can be read.
 */
export const hookDoQueSeViuNoJoca = (
  threadId: ThreadId,
  deSubagentes: Map<string, string>,
): HookCallback | undefined => {
  const travao = travaoDasRegras();
  if (travao === undefined) return undefined;
  return (input) => {
    if (input.hook_event_name === "PostToolUse" && !input.tool_name.startsWith("mcp__t3-code__")) {
      travao.observar(
        {
          threadId,
          superficie: "claude",
          ferramenta: input.tool_name,
          argumentos: input.tool_input,
        },
        input.tool_response,
      );
    }
    switch (input.hook_event_name) {
      case "PostToolUse":
      case "PostToolUseFailure":
      case "PermissionDenied": {
        deSubagentes.delete(input.tool_use_id);
        const saida = input.hook_event_name === "PostToolUse" ? input.tool_response : null;
        const continua =
          typeof saida === "object" && saida !== null && "backgroundTaskId" in saida
            ? saida.backgroundTaskId !== undefined
            : false;
        return travao.acabou(threadId, input.tool_use_id, continua).then(() => ({}));
      }
      default:
        return Promise.resolve({});
    }
  };
};
