// JOCA: REG
import { afterEach, assert, describe, it } from "@effect/vitest";
import { ThreadId } from "@t3tools/contracts";

import { hookDasRegrasDoJoca, saidaDoHook } from "./claude.ts";
import { definirTravaoDasRegras } from "./travaoRegisto.ts";

afterEach(() => definirTravaoDasRegras(undefined));

const chamada = {
  hook_event_name: "PreToolUse",
  tool_name: "Bash",
  tool_input: { command: "git push" },
  tool_use_id: "u",
  session_id: "s",
  transcript_path: "",
  cwd: "",
} as const;
const opcoes = { signal: new AbortController().signal };
const recusada = {
  hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny" },
};

describe("saidaDoHook", () => {
  it("denies with the reason on Pedir and Bloquear, and says nothing on Permitir", () => {
    for (const veredito of [
      { _tag: "Pedir", motivo: "pede", noticeId: "n" } as const,
      { _tag: "Bloquear", motivo: "bloqueia" } as const,
    ]) {
      assert.deepStrictEqual(saidaDoHook(veredito), {
        hookSpecificOutput: {
          hookEventName: "PreToolUse",
          permissionDecision: "deny",
          permissionDecisionReason: veredito.motivo,
        },
      });
    }
    assert.deepStrictEqual(saidaDoHook({ _tag: "Permitir" }), {});
  });
});

describe("hookDasRegrasDoJoca", () => {
  it("is absent without registered rules", () => {
    assert.isUndefined(hookDasRegrasDoJoca(ThreadId.make("t")));
  });

  it("asks the rules with the thread, tool and input, also for an agent of Claude's own", async () => {
    const vistos: Array<unknown> = [];
    definirTravaoDasRegras({
      decidir: (pedido) => {
        vistos.push(pedido);
        return Promise.resolve({ _tag: "Bloquear", motivo: "não" });
      },
    });
    const hook = hookDasRegrasDoJoca(ThreadId.make("t"))!;
    const pedido = {
      threadId: "t",
      superficie: "claude",
      ferramenta: "Bash",
      argumentos: { command: "git push" },
    };
    assert.containSubset(await hook(chamada, "u", opcoes), recusada);
    const doAgente = { ...chamada, agent_id: "a1", agent_type: "general-purpose" };
    assert.containSubset(await hook(doAgente, "u", opcoes), recusada);
    assert.deepStrictEqual(vistos, [pedido, pedido]);
  });
});
