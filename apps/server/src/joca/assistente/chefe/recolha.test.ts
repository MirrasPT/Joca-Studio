// JOCA: JOCA-CHEFE
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { McpSchema } from "effect/ai";
import { describe, expect, it } from "vite-plus/test";

import { trabalhadorDaChamada } from "./recolha.ts";
import type { ChamadaObservada } from "./registo.ts";

const AGORA = "2026-12-01T10:00:00.000Z";
const local = EnvironmentId.make("environment-pc");
const jocaThreadId = ThreadId.make("thread:joca");

const chamada = (extra: Partial<ChamadaObservada>): ChamadaObservada => ({
  ferramenta: "t3_thread_launch",
  argumentos: {},
  resultado: {},
  jocaThreadId,
  ambienteLocal: local,
  ...extra,
});

const lancamento = {
  threadId: "thread:trabalhador",
  projectId: "project:loja",
  modelSelection: { instanceId: "claude", model: "claude-haiku" },
  runId: "run-1",
  status: "running",
};

describe("trabalhadorDaChamada", () => {
  it("reads a launch from the tool's structured result", () => {
    expect(
      trabalhadorDaChamada(
        chamada({
          argumentos: {
            environmentId: "environment-mac",
            as: "chat",
            title: "Checkout",
            message: "Corrige o botão de pagar",
          },
          resultado: new McpSchema.CallToolResult({
            isError: false,
            structuredContent: lancamento,
            content: [],
          }),
        }),
        AGORA,
      ),
    ).toEqual({
      environmentId: EnvironmentId.make("environment-mac"),
      maquina: null,
      threadId: ThreadId.make("thread:trabalhador"),
      projectId: "project:loja",
      titulo: "Checkout",
      tarefa: "Corrige o botão de pagar",
      modelo: "claude-haiku",
      jocaThreadId,
      lancadoEm: AGORA,
    });
  });

  it("reads a send without project or title, which the sweep fills", () => {
    const trabalhador = trabalhadorDaChamada(
      chamada({
        ferramenta: "t3_thread_send",
        argumentos: { threadId: "thread:aberto", message: "Faz o deploy de staging" },
        resultado: { threadId: "thread:aberto", runId: "run-2", status: "queued" },
      }),
      AGORA,
    );
    expect(trabalhador).toMatchObject({
      environmentId: null,
      threadId: "thread:aberto",
      projectId: null,
      titulo: "",
      modelo: null,
      tarefa: "Faz o deploy de staging",
    });
  });

  it("treats the local environment id as this machine", () => {
    expect(
      trabalhadorDaChamada(
        chamada({ argumentos: { environmentId: local, as: "chat" }, resultado: lancamento }),
        AGORA,
      )?.environmentId,
    ).toBeNull();
  });

  it("leaves a bot to the bots' own follower", () => {
    expect(trabalhadorDaChamada(chamada({ resultado: lancamento }), AGORA)).toBeNull();
  });

  it("records nothing for an error or a result that does not decode", () => {
    expect(
      trabalhadorDaChamada(
        chamada({
          argumentos: { as: "chat" },
          resultado: new McpSchema.CallToolResult({ isError: true, content: [] }),
        }),
        AGORA,
      ),
    ).toBeNull();
    expect(
      trabalhadorDaChamada(chamada({ argumentos: { as: "chat" }, resultado: { ok: true } }), AGORA),
    ).toBeNull();
    expect(
      trabalhadorDaChamada(chamada({ argumentos: { as: "chat" }, resultado: "texto" }), AGORA),
    ).toBeNull();
  });

  it("scrubs secrets and cuts the task to 200 characters", () => {
    const trabalhador = trabalhadorDaChamada(
      chamada({
        argumentos: { as: "chat", message: `password: hunter2 ${"x".repeat(400)}` },
        resultado: lancamento,
      }),
      AGORA,
    );
    expect(trabalhador?.tarefa).not.toContain("hunter2");
    expect(trabalhador?.tarefa.length).toBe(200);
  });
});
