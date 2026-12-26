// JOCA: REG
import {
  type OrchestrationV2ProviderTurn,
  type OrchestrationV2TurnItem,
  ScheduledTaskId,
  ThreadId,
} from "@t3tools/contracts";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../../../../config.ts";
import { JocaRegisto } from "../tipos.ts";
import { entradaDoItem, entradaDoTurno } from "./captura.ts";
import * as JocaRegistoLayer from "./JocaRegisto.ts";

const threadId = ThreadId.make("thread:joca");
const quando = DateTime.makeUnsafe("2026-11-30T10:00:00.000Z");
const chat = { type: "chat", threadId, title: "JOCA", request: "Publica o site" } as const;
const rotina = {
  type: "routine",
  routineId: ScheduledTaskId.make("task-1"),
  name: "Página",
  threadId,
} as const;

const item = (extra: Record<string, unknown>) =>
  ({
    id: "item-1",
    threadId,
    runId: "run-1",
    nodeId: null,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal: 1,
    status: "completed",
    title: null,
    startedAt: quando,
    completedAt: quando,
    updatedAt: quando,
    ...extra,
  }) as unknown as OrchestrationV2TurnItem;

describe("entradaDoItem", () => {
  it("logs a finished command with its origin and never its output", () => {
    const entrada = entradaDoItem(
      item({
        type: "command_execution",
        input: "git push origin main",
        output: "SEGREDO-DA-SAIDA",
        exitCode: 0,
      }),
      chat,
    );
    expect(entrada).toMatchObject({
      kind: "command",
      action: "git push origin main",
      result: "ok",
      origin: chat,
      threadId,
      at: "2026-11-30T10:00:00.000Z",
    });
    expect(JSON.stringify(entrada)).not.toContain("SEGREDO-DA-SAIDA");
    expect(
      entradaDoItem(item({ type: "command_execution", input: "false", exitCode: 1 }), chat)?.result,
    ).toBe("failed");
  });

  it("keeps only the length of text typed into a page", () => {
    const entrada = entradaDoItem(
      item({
        type: "dynamic_tool",
        toolName: "preview_act",
        input: { action: "type", locator: "#senha", text: "MinhaPass!" },
        output: { ok: true },
      }),
      rotina,
    );
    expect(entrada?.action).toContain("[texto: 10 caracteres]");
    expect(JSON.stringify(entrada)).not.toContain("MinhaPass");
    expect(entrada?.origin).toEqual(rotina);
  });

  it("keeps only the label of a secret request and the name of a changed file", () => {
    const segredo = entradaDoItem(
      item({
        type: "secret_request",
        label: "Gmail",
        reason: "para ler o email",
        secretStatus: "saved",
      }),
      chat,
    );
    expect(segredo).toMatchObject({ kind: "secret", action: "asked for a secret («Gmail»)" });
    const ficheiro = entradaDoItem(
      item({ type: "file_change", fileName: "src/a.ts", newStr: "const k = 'x';" }),
      chat,
    );
    expect(ficheiro?.action).toBe("changed src/a.ts");
  });

  it("never writes down a password or a PIN, in the memory tool, another tool or a command", () => {
    const BANCO = "A palavra-passe do banco é Xp!2026-abacate.";
    const PIN = "O PIN é 4821";
    const ferramenta = (toolName: string, input: unknown) =>
      entradaDoItem(item({ type: "dynamic_tool", toolName, input }), chat)?.action ?? "";
    // Claude and Codex name the same tool differently.
    for (const nome of ["mcp__t3-code__joca_memory", "t3-code.joca_memory"]) {
      for (const segredo of [BANCO, PIN, "Mora no Porto"]) {
        const acao = ferramenta(nome, {
          scope: "global",
          operations: [{ action: "patch", oldText: segredo, content: segredo }],
        });
        expect(acao).not.toContain(segredo);
        expect(acao).toContain(`[texto: ${segredo.length} caracteres]`);
      }
    }
    const escritas = [
      ferramenta("t3_thread_send", { message: `Para entrares:\n"${BANCO}"` }),
      ferramenta("t3_thread_send", { message: PIN }),
      ferramenta("Bash", { command: `echo "${BANCO}" >> notas.txt` }),
      ...[BANCO, PIN].map(
        (segredo) =>
          entradaDoItem(
            item({ type: "command_execution", input: `echo '${segredo}' > notas.txt` }),
            chat,
          )?.action ?? "",
      ),
    ];
    for (const acao of escritas) {
      expect(acao).not.toMatch(/Xp!2026|4821/u);
      expect(acao).toContain("[segredo]");
    }
    expect(
      entradaDoItem(
        item({
          type: "command_execution",
          input: "git push origin main && grep -rn password src/",
        }),
        chat,
      )?.action,
    ).toBe("git push origin main && grep -rn password src/");
  });

  it("ignores running items and other item types", () => {
    expect(
      entradaDoItem(item({ type: "command_execution", input: "ls", status: "running" }), chat),
    ).toBeNull();
    expect(entradaDoItem(item({ type: "assistant_message", text: "olá" }), chat)).toBeNull();
  });
});

describe("entradaDoTurno", () => {
  it("logs a routine's finished turn with complete token counts", () => {
    const turn = {
      status: "completed",
      completedAt: quando,
      turnTokenUsage: {
        usageScope: "main_agent",
        hasSubagents: false,
        usageStatus: "complete",
        inputTokens: 1200,
        outputTokens: 300,
      },
    } as unknown as OrchestrationV2ProviderTurn;
    expect(entradaDoTurno(turn, rotina)).toMatchObject({
      kind: "turn",
      origin: rotina,
      cost: { jocaTurn: true, inputTokens: 1200, outputTokens: 300 },
    });
    const parcial = entradaDoTurno(
      { ...turn, turnTokenUsage: { ...turn.turnTokenUsage!, usageStatus: "partial" } } as never,
      rotina,
    );
    expect(parcial?.cost).toEqual({ jocaTurn: true });
    expect(entradaDoTurno({ ...turn, status: "running" } as never, rotina)).toBeNull();
  });
});

it.effect("the log keeps no password from what the person asked in the chat", () =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const baseDir = yield* fileSystem.makeTempDirectoryScoped({ prefix: "joca-captura-test-" });
    const layer = JocaRegistoLayer.layer.pipe(
      Layer.provideMerge(
        Layer.mergeAll(ServerConfig.layerTest(baseDir, baseDir), SecureRandom.layerWebCrypto),
      ),
    );
    yield* Effect.gen(function* () {
      const registo = yield* JocaRegisto;
      const gravada = yield* registo.mudancas.pipe(
        Stream.take(1),
        Stream.runDrain,
        Effect.forkScoped,
      );
      yield* Effect.yieldNow;
      yield* registo.registar({
        origin: { ...chat, request: "A senha do banco é Girassol. Entra lá" },
        kind: "command",
        action: "ls",
        actionKind: null,
        result: "ok",
      });
      yield* Fiber.join(gravada);
      const [entrada] = yield* registo.recentes(1);
      expect(entrada?.origin).toMatchObject({ request: "[segredo] Entra lá" });
    }).pipe(Effect.provide(layer));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
