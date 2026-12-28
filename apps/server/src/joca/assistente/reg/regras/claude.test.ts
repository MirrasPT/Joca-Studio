// JOCA: REG
import { afterEach, assert, describe, it, vi } from "@effect/vitest";
import { ThreadId } from "@t3tools/contracts";

import { claudeMcpToolSaysReadOnly } from "../../../../orchestration-v2/Adapters/ClaudeAdapter.ts";
import {
  chamadaDoClaude,
  hookDasRegrasDoJoca,
  hookDoQueSeViuNoJoca,
  saidaDoHook,
} from "./claude.ts";
import { hookDoPerfilDoJoca } from "../../perfil.ts";
import { definirTravaoDasRegras, type TravaoDasRegras } from "./travaoRegisto.ts";

afterEach(() => definirTravaoDasRegras(undefined));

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
  it("says a server declared its tool read-only, and asks only for tools that list things", async () => {
    const declaradas: Array<unknown> = [];
    const perguntadas: Array<string> = [];
    definirTravaoDasRegras({
      decidir: (pedido) => {
        declaradas.push(pedido.declaradaSoLeitura);
        return Promise.resolve({ _tag: "Permitir" });
      },
      observar: () => undefined,
      pedirAoDono: () => Promise.resolve({ _tag: "Permitir" }),
      acabou: () => Promise.resolve(),
    });
    const status = (server: string, readOnly: boolean) => ({
      name: server,
      tools: [{ name: "orders_list", annotations: { readOnly } }],
    });
    const statuses = [status("a loja", true), status("outra", false)];
    const hook = hookDasRegrasDoJoca(ThreadId.make("t"), new Map(), (tool) => {
      perguntadas.push(tool);
      return Promise.resolve(claudeMcpToolSaysReadOnly(statuses, tool));
    })!;
    for (const tool_name of [
      "mcp__a_loja__orders_list",
      "mcp__outra__orders_list",
      "mcp__a_loja__delete_order",
    ]) {
      await hook(
        { hook_event_name: "PreToolUse", tool_name, tool_input: {} } as never,
        "id",
        {} as never,
      );
    }
    assert.deepEqual(declaradas, [true, undefined, undefined]);
    assert.deepEqual(perguntadas, ["mcp__a_loja__orders_list", "mcp__outra__orders_list"]);
    // Two servers whose names come out the same: nobody knows which one said it.
    assert.isFalse(
      claudeMcpToolSaysReadOnly(
        [status("a loja", true), status("a.loja", true)],
        "mcp__a_loja__orders_list",
      ),
    );
  });

  it("keeps a call Claude may still ask about, until it ends, for YOLO mode to answer it", async () => {
    const correr = { hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: {} };
    const fio = ThreadId.make("t");
    const passar = async (tool_use_id: string, aprovada?: true) => {
      definirTravaoDasRegras({
        decidir: () => Promise.resolve({ _tag: "Permitir", ...(aprovada && { aprovada }) }),
        observar: () => undefined,
        pedirAoDono: () => Promise.resolve({ _tag: "Permitir" }),
        acabou: () => Promise.resolve(),
      });
      await hookDasRegrasDoJoca(fio, new Map())!(
        { ...correr, tool_use_id } as never,
        "id",
        {} as never,
      );
    };
    await passar("por-perguntar");
    await passar("aprovada", true);
    assert.include(chamadaDoClaude("por-perguntar"), { threadId: fio, ferramenta: "Bash" });
    assert.isUndefined(chamadaDoClaude("aprovada"));
    await hookDoQueSeViuNoJoca(fio, new Map())!(
      { ...correr, hook_event_name: "PostToolUseFailure", tool_use_id: "por-perguntar" } as never,
      "id",
      {} as never,
    );
    assert.isUndefined(chamadaDoClaude("por-perguntar"));
  });

  it("is absent without a registered brake", () => {
    assert.isUndefined(hookDasRegrasDoJoca(ThreadId.make("t"), new Map()));
  });

  it("asks the brake with the thread, tool, input and who runs it", async () => {
    const vistos: Array<unknown> = [];
    definirTravaoDasRegras({
      decidir: (pedido) => {
        vistos.push(pedido);
        return Promise.resolve({ _tag: "Bloquear", motivo: "não" });
      },
      observar: () => undefined,
      pedirAoDono: () => Promise.resolve({ _tag: "Permitir" }),
      acabou: () => Promise.resolve(),
    });
    const hook = hookDasRegrasDoJoca(ThreadId.make("t"), new Map())!;
    const saida = await hook(
      {
        hook_event_name: "PreToolUse",
        tool_name: "Bash",
        tool_input: { command: "git push" },
        tool_use_id: "u",
        agent_id: "ajudante",
        session_id: "s",
        transcript_path: "",
        cwd: "",
      },
      "u",
      { signal: new AbortController().signal },
    );
    assert.deepStrictEqual(vistos, [
      {
        threadId: "t",
        superficie: "claude",
        ferramenta: "Bash",
        argumentos: { command: "git push" },
        chamada: "u",
        deSubagente: "ajudante",
      },
    ]);
    assert.strictEqual(
      (saida as { hookSpecificOutput?: { permissionDecision?: string } }).hookSpecificOutput
        ?.permissionDecision,
      "deny",
    );
  });
});

describe("hookDoQueSeViuNoJoca", () => {
  it("tells the brake that a command ended, however it ended, or went on in the background", async () => {
    const acabados: Array<unknown> = [];
    definirTravaoDasRegras({
      decidir: () => Promise.resolve({ _tag: "Permitir" }),
      observar: () => undefined,
      pedirAoDono: () => Promise.resolve({ _tag: "Permitir" }),
      acabou: (...fim) => Promise.resolve(void acabados.push(fim)),
    });
    const hook = hookDoQueSeViuNoJoca(ThreadId.make("t"), new Map())!;
    const comando = {
      tool_name: "Bash",
      tool_input: { command: "git push" },
      session_id: "s",
      transcript_path: "",
      cwd: "",
    };
    const correr = (input: Parameters<typeof hook>[0]) =>
      hook(input, undefined, { signal: new AbortController().signal });
    const depois = { ...comando, hook_event_name: "PostToolUse" } as const;
    await correr({ ...depois, tool_use_id: "bem", tool_response: { stdout: "" } });
    await correr({ ...depois, tool_use_id: "fundo", tool_response: { backgroundTaskId: "b1" } });
    await correr({
      ...comando,
      hook_event_name: "PostToolUseFailure",
      tool_use_id: "mal",
      error: "exit 1",
    });
    await correr({
      ...comando,
      hook_event_name: "PermissionDenied",
      tool_use_id: "recusado",
      reason: "no",
    });
    await correr({ ...comando, hook_event_name: "PreToolUse", tool_use_id: "antes" });
    assert.deepStrictEqual(acabados, [
      ["t", "bem", false],
      ["t", "fundo", true],
      ["t", "mal", false],
      ["t", "recusado", false],
    ]);
  });
});

describe("a call that cannot be read", () => {
  afterEach(() => vi.useRealTimers());

  const chamada = {
    hook_event_name: "PreToolUse",
    tool_name: "Bash",
    tool_input: { command: "rm -rf ../outra" },
    tool_use_id: "u",
    session_id: "s",
    transcript_path: "",
    cwd: "",
  } as const;
  const opcoes = { signal: new AbortController().signal };
  const recusada = {
    hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny" },
  };
  const travaoQue = (decidir: TravaoDasRegras["decidir"]) => {
    definirTravaoDasRegras({
      decidir,
      observar: () => undefined,
      pedirAoDono: () => Promise.resolve({ _tag: "Permitir" }),
      acabou: () => Promise.resolve(),
    });
    return hookDasRegrasDoJoca(ThreadId.make("t"), new Map())!;
  };

  // Claude Code runs the command when a hook throws or answers nothing.
  it("is refused when the reading fails or answers nothing", async () => {
    for (const decidir of [
      () => Promise.reject(new Error("rebentou")),
      () => Promise.resolve(undefined as never),
    ]) {
      assert.containSubset(await travaoQue(decidir)(chamada, "u", opcoes), recusada);
    }
    for (const regras of [
      () => Promise.reject(new Error("rebentou")),
      () => Promise.resolve(undefined as never),
      () => {
        throw new Error("rebentou");
      },
    ]) {
      const hook = hookDoPerfilDoJoca(regras);
      assert.containSubset(await hook({ ...chamada, tool_name: "Read" }, "u", opcoes), recusada);
    }
  });

  it("is judged the same when an agent of Claude's own makes it", async () => {
    const vistas: Array<unknown> = [];
    const hook = travaoQue((pedido) => {
      vistas.push([pedido.threadId, pedido.ferramenta]);
      return Promise.resolve({ _tag: "Bloquear", motivo: "não" });
    });
    const doAgente = { ...chamada, agent_id: "a1", agent_type: "general-purpose" };
    assert.containSubset(await hook(doAgente, "u", opcoes), recusada);
    assert.deepStrictEqual(vistas, [["t", "Bash"]]);
  });

  it("is refused after a minute without an answer", async () => {
    vi.useFakeTimers();
    let saida: unknown;
    void travaoQue(() => new Promise(() => {}))(chamada, "u", opcoes).then((um) => (saida = um));
    await vi.advanceTimersByTimeAsync(59_999);
    assert.isUndefined(saida);
    await vi.advanceTimersByTimeAsync(1);
    assert.containSubset(saida, recusada);
  });
});
