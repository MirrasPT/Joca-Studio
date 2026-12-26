import { assert, it } from "@effect/vitest";
import {
  AssistantId,
  CommandId,
  MessageId,
  ProjectId,
  ProviderInstanceId,
  type ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import type * as McpToolkitSupport from "../../../testkit/McpToolkitSupport.ts";
import * as ServerConfig from "../../config.ts";
import * as EffectWorker from "../../orchestration-v2/EffectWorker.ts";
import * as ProjectionStore from "../../orchestration-v2/ProjectionStore.ts";
import * as ThreadManagementService from "../../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../../project/ProjectService.ts";
import * as JocaMemoria from "../assistente/memoria/JocaMemoria.ts";
import { bancada, FORNECEDORES } from "./bancada.testkit.ts";
import * as JocaGestao from "./gestao.ts";

it.effect(
  "each agent gets the same memory: the shared one, and only its own assistant's notes",
  () => {
    const turns: Array<McpToolkitSupport.ScriptedStartedTurn> = [];
    return Effect.gen(function* () {
      const gestao = yield* JocaGestao.JocaAssistentesGestao;
      const memoria = yield* JocaMemoria.JocaMemoria;
      const projects = yield* ProjectService.ProjectService;
      const threads = yield* ThreadManagementService.ThreadManagementService;
      const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { baseDir } = yield* ServerConfig.ServerConfig;
      /** What the agent was sent before the person's words. */
      const recebido = Effect.fnUntraced(function* (threadId: ThreadId) {
        yield* threads.dispatch({
          type: "message.dispatch",
          commandId: CommandId.make(`envia:${threadId}`),
          threadId,
          messageId: MessageId.make(`mensagem:${threadId}`),
          text: "Bom dia",
          attachments: [],
          dispatchMode: { type: "start_immediately" },
          createdBy: "user",
          creationSource: "web",
        });
        yield* worker.drain();
        const turn = turns.find((started) => started.turn.threadId === threadId)?.turn;
        return { texto: turn?.message.text ?? "", agente: turn?.modelSelection.instanceId };
      });

      yield* memoria.aplicar({
        scope: { type: "global" },
        operations: [{ action: "add", content: "Gosta de café" }],
        origem: "agent",
      });
      const pasta = path.join(baseDir, "site");
      yield* fileSystem.makeDirectory(pasta);
      const { project } = yield* projects.bootstrap({
        commandId: CommandId.make("site"),
        projectId: ProjectId.make("site"),
        title: "Site",
        workspaceRoot: pasta,
      });
      yield* memoria.aplicar({
        scope: { type: "project", projectId: project.id },
        operations: [{ action: "add", content: "O site usa WordPress" }],
        origem: "agent",
      });

      const doAssistente: Array<string> = [];
      const doChat: Array<string> = [];
      for (const fornecedor of FORNECEDORES) {
        const id = AssistantId.make(`assistente-${fornecedor}`);
        const modelSelection = { instanceId: ProviderInstanceId.make(fornecedor), model: "test" };
        const criado = yield* gestao.criar({
          requestId: id,
          name: "Bia",
          instructions: "Trata das encomendas.",
          modelSelection,
        });
        const nota = `Nota de ${fornecedor}`;
        yield* memoria.aplicar({
          scope: { type: "assistant", assistantId: id },
          operations: [{ action: "add", content: nota }],
          origem: "agent",
        });
        const { texto, agente } = yield* recebido(criado.mainThreadId!);
        assert.equal(agente, modelSelection.instanceId);
        doAssistente.push(
          texto
            .replaceAll(nota, "NOTA")
            .replaceAll(id, "ID")
            .replaceAll(criado.mainThreadId!, "CHAT")
            .replace(/\[\d+% — \d+/gu, "[N"),
        );

        const chat = yield* gestao.chatDoProjeto(project.id, "Site");
        yield* threads.dispatch({
          type: "thread.model-selection.set",
          commandId: CommandId.make(`modelo:${fornecedor}`),
          threadId: chat,
          modelSelection,
        });
        const normal = yield* recebido(chat);
        assert.equal(normal.agente, modelSelection.instanceId);
        doChat.push(normal.texto);
        yield* threads.dispatch({
          type: "thread.archive",
          commandId: CommandId.make(`arquiva:${fornecedor}`),
          threadId: chat,
        });
      }

      for (const texto of [...doAssistente, ...doChat]) assert.include(texto, "Gosta de café");
      for (const texto of doAssistente) {
        assert.include(texto, "NOTA");
        assert.include(texto, "«Bia»");
        assert.include(texto, "Trata das encomendas.");
        for (const outro of FORNECEDORES) assert.notInclude(texto, `Nota de ${outro}`);
        assert.notInclude(texto, "WordPress");
      }
      for (const texto of doChat) {
        assert.include(texto, "O site usa WordPress");
        for (const outro of FORNECEDORES) assert.notInclude(texto, `Nota de ${outro}`);
        assert.notInclude(texto, "«Bia»");
      }
      assert.equal(new Set(doAssistente).size, 1);
      assert.equal(new Set(doChat).size, 1);
    }).pipe(
      Effect.provide(
        Layer.mergeAll(JocaGestao.layer, JocaMemoria.layer).pipe(
          Layer.provideMerge(ProjectionStore.layer),
          Layer.provideMerge(bancada({ turns })),
        ),
      ),
    );
  },
);
