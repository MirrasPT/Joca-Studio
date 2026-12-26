// JOCA: USO
// oxlint-disable effecttsgo/node-builtin-import -- a real temporary folder for the append path.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { EnvironmentId, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import { McpSchema } from "effect/ai";
import * as Effect from "effect/Effect";
import { it } from "@effect/vitest";
import { describe, expect } from "vite-plus/test";

import * as ServerConfig from "../../config.ts";
import * as McpInvocationContext from "../../mcp/McpInvocationContext.ts";
import { comRegistoDeUso, origemDaChamada, registarFerramentaNoUso } from "./mcp.ts";
import { escreverUso, ficheiroDoMes, linhaDeUso, pastaDoUso } from "./registo.ts";
import { lerLinhas, resumirUso, textoDoResumo } from "./resumo.ts";

const T = "2026-12-21T10:00:00.000Z";

const scope = (
  extra: Partial<McpInvocationContext.McpInvocationScope> = {},
): McpInvocationContext.McpInvocationScope => ({
  environmentId: EnvironmentId.make("environment-pc"),
  capabilities: new Set(),
  issuedAt: 0,
  requestNamespace: "teste",
  thread: {
    threadId: ThreadId.make("thread-1"),
    providerSessionId: "sessao",
    providerInstanceId: ProviderInstanceId.make("claude"),
  },
  client: undefined,
  ...extra,
});

/** Every line in the folder's month files: the writes are synchronous. */
const lerPasta = (pasta: string) =>
  NodeFS.readdirSync(pasta)
    .filter((nome) => nome.endsWith(".jsonl"))
    .toSorted()
    .map((nome) => NodeFS.readFileSync(NodePath.join(pasta, nome), "utf8"))
    .join("");

describe("linhaDeUso", () => {
  it("keeps only names, origin, result and time", () => {
    const linha = linhaDeUso({
      t: T,
      tipo: "ferramenta",
      nome: "preview_open",
      origem: "agente",
      provider: "claude",
      threadId: "thread-1",
      ok: false,
      erro: "PreviewError",
      ms: 12.4,
    });
    expect(JSON.parse(linha!)).toEqual({
      t: T,
      tipo: "ferramenta",
      nome: "preview_open",
      origem: "agente",
      provider: "claude",
      threadId: "thread-1",
      ok: false,
      erro: "PreviewError",
      ms: 12,
    });
  });

  it("refuses free text as a name and never stores an error's text", () => {
    expect(
      linhaDeUso({
        t: T,
        tipo: "interface",
        nome: "https://x.pt/?token=1",
        origem: "dono",
        ok: true,
      }),
    ).toBeNull();
    const linha = JSON.parse(
      linhaDeUso({
        t: T,
        tipo: "ferramenta",
        nome: "t3_thread_send",
        origem: "agente",
        ok: false,
        erro: "the password abc is wrong",
      })!,
    );
    expect(linha.erro).toBe("erro");
  });
});

describe("origemDaChamada", () => {
  it("tells a chat's agent, a subagent, a routine and an outside client apart", () => {
    expect(origemDaChamada(scope())).toBe("agente");
    expect(
      origemDaChamada(
        scope({
          thread: {
            threadId: ThreadId.make("t"),
            providerSessionId: "s",
            providerInstanceId: ProviderInstanceId.make("codex"),
            subagent: true,
          },
        }),
      ),
    ).toBe("subagente");
    expect(origemDaChamada(scope({ jocaRotina: true }))).toBe("rotina");
    expect(origemDaChamada(scope({ thread: undefined }))).toBe("cliente");
  });
});

describe("comRegistoDeUso", () => {
  it.effect("logs successes, refusals and failures without the arguments", () =>
    Effect.gen(function* () {
      const stateDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "joca-uso-"));
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => NodeFS.rmSync(stateDir, { recursive: true, force: true })),
      );
      registarFerramentaNoUso("joca_memory");
      const comContexto = <A, E>(efeito: Effect.Effect<A, E>) =>
        efeito.pipe(
          Effect.provideService(ServerConfig.ServerConfig, { stateDir } as never),
          Effect.provideService(McpInvocationContext.McpInvocationContext, scope()),
          Effect.exit,
        );
      yield* comContexto(
        comRegistoDeUso("joca_memory", () => Effect.succeed({ ok: 1 }))({ segredo: "x" }),
      );
      yield* comContexto(
        comRegistoDeUso("preview_open", () =>
          Effect.succeed(new McpSchema.CallToolResult({ isError: true, content: [] })),
        )({}),
      );
      const falha = yield* comContexto(
        comRegistoDeUso("t3_thread_send", () => Effect.fail({ _tag: "ThreadNotFound" as const }))(
          {},
        ),
      );
      expect(falha._tag).toBe("Failure");

      const texto = lerPasta(pastaDoUso(stateDir));
      expect(texto).not.toContain("segredo");
      expect(lerLinhas(texto).map((l) => [l.nome, l.ok, l.erro ?? null, l.origem])).toEqual([
        ["joca_memory", true, null, "agente"],
        ["preview_open", false, "isError", "agente"],
        ["t3_thread_send", false, "ThreadNotFound", "agente"],
      ]);
      const conhecidas = JSON.parse(
        NodeFS.readFileSync(NodePath.join(pastaDoUso(stateDir), "ferramentas.json"), "utf8"),
      );
      expect(conhecidas).toContain("joca_memory");
    }).pipe(Effect.scoped),
  );

  it.effect("runs the tool untouched when the server config is not in context", () =>
    Effect.gen(function* () {
      expect(yield* comRegistoDeUso("x", () => Effect.succeed(7))(undefined)).toBe(7);
    }),
  );
});

describe("escreverUso", () => {
  it("splits lines by month", () => {
    const stateDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "joca-uso-"));
    try {
      escreverUso(stateDir, [
        {
          t: "2026-11-30T23:00:00.000Z",
          tipo: "interface",
          nome: "painel:terminal",
          origem: "dono",
          ok: true,
        },
        { t: T, tipo: "interface", nome: "painel:files", origem: "dono", ok: true },
      ]);
      const pasta = pastaDoUso(stateDir);
      expect(NodeFS.readFileSync(ficheiroDoMes(pasta, "2026-11"), "utf8")).toContain(
        "painel:terminal",
      );
      expect(NodeFS.readFileSync(ficheiroDoMes(pasta, T), "utf8")).toContain("painel:files");
    } finally {
      NodeFS.rmSync(stateDir, { recursive: true, force: true });
    }
  });
});

describe("resumirUso", () => {
  const linhas = lerLinhas(
    [
      {
        t: "2026-12-01T09:00:00.000Z",
        tipo: "ferramenta",
        nome: "preview_open",
        origem: "agente",
        provider: "claude",
        ok: true,
        ms: 40,
      },
      {
        t: "2026-12-02T09:00:00.000Z",
        tipo: "ferramenta",
        nome: "preview_open",
        origem: "rotina",
        provider: "codex",
        ok: false,
        erro: "Timeout",
        ms: 900,
      },
      {
        t: "2026-12-03T09:00:00.000Z",
        tipo: "ferramenta",
        nome: "preview_open",
        origem: "agente",
        provider: "claude",
        ok: true,
        ms: 60,
      },
      {
        t: "2026-12-03T10:00:00.000Z",
        tipo: "interface",
        nome: "painel:terminal",
        origem: "dono",
        ok: true,
      },
      {
        t: "2026-10-01T09:00:00.000Z",
        tipo: "ferramenta",
        nome: "html_render",
        origem: "agente",
        ok: true,
      },
    ]
      .map((linha) => JSON.stringify(linha))
      .join("\n") + "\n{partida",
  );

  it("ranks the period's most used, most failing and never used parts", () => {
    const resumo = resumirUso({
      linhas,
      desde: "2026-11-21T00:00:00.000Z",
      ate: "2026-12-21T00:00:00.000Z",
      ferramentasConhecidas: ["preview_open", "html_render", "delegate_task"],
      partesDaInterface: ["painel:terminal", "painel:files"],
    });
    expect(resumo.totalDeEventos).toBe(4);
    expect(resumo.maisUsadas[0]).toMatchObject({
      nome: "preview_open",
      total: 3,
      erros: 1,
      msMediana: 60,
      porOrigem: { agente: 2, rotina: 1 },
      porProvider: { claude: 2, codex: 1 },
      errosPorEtiqueta: { Timeout: 1 },
    });
    expect(resumo.maisErros.map((p) => p.nome)).toEqual(["preview_open"]);
    expect(resumo.nuncaUsadas).toEqual([
      { tipo: "ferramenta", nome: "delegate_task" },
      { tipo: "ferramenta", nome: "html_render" },
      { tipo: "interface", nome: "painel:files" },
    ]);
    expect(textoDoResumo(resumo)).toContain("Nunca usadas (3)");
  });
});
