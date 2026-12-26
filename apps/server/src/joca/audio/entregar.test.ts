import { assert, it } from "@effect/vitest";
import {
  AssistantId,
  CommandId,
  EnvironmentId,
  jocaAudioMessageId,
  MessageId,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import type { ScriptedStartedTurn } from "../../../testkit/McpToolkitSupport.ts";
import { ClaudeProviderCapabilities } from "../../orchestration-v2/Adapters/ClaudeAdapterSupport.ts";
import * as Orchestrator from "../../orchestration-v2/Orchestrator.ts";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import { bancada } from "../assistentes/bancada.testkit.ts";
import * as Gestao from "../assistentes/gestao.ts";
import { pararTudoDeTeste } from "../copias/parar.testkit.ts";
import { postJocaAudio } from "./entregar.ts";

const jobId = "00000000-0000-4000-8000-000000000001";

const setup = Effect.gen(function* () {
  const threads = yield* ThreadManagement.ThreadManagementService;
  const { mainThreadId } = yield* (yield* Gestao.JocaAssistentesGestao).criar({
    requestId: AssistantId.make("0d9c1a52-8f0e-4b6e-9d53-5b1f6f0a7c11"),
    name: "Bia",
    instructions: "Revê a loja.",
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "test" },
  });
  const threadId = mainThreadId!;
  const said = Effect.map(threads.getThreadProjection(threadId), ({ messages }) =>
    messages.filter(({ text }) => text.includes("Olá")).map(({ id }) => id as string),
  );
  return { threads, threadId, said, audio: { threadId, jobId, text: "Olá" } };
});

const layerTest = Gestao.layer.pipe(Layer.provideMerge(bancada()));

it.effect("one audio is one message, whoever posts it and whatever answer got lost", () =>
  Effect.gen(function* () {
    const { threads, threadId, said, audio } = yield* setup;
    const answerLost = {
      ...threads,
      sendToThread: (input: Parameters<typeof threads.sendToThread>[0]) =>
        threads.sendToThread(input).pipe(
          Effect.andThen(
            Effect.fail(
              new Orchestrator.OrchestratorDispatchError({
                commandId: input.commandId,
                commandType: "message.dispatch",
              }),
            ),
          ),
        ),
    };
    yield* Effect.exit(postJocaAudio(answerLost, audio));
    assert.deepEqual(yield* said, [jocaAudioMessageId(jobId)]);

    const linkedSender = {
      environmentId: EnvironmentId.make("vps"),
      threadId: ThreadId.make("there"),
      title: "Telemóvel",
      dictated: true as const,
    };
    const results = yield* Effect.all(
      [
        postJocaAudio(threads, audio),
        postJocaAudio(threads, audio),
        postJocaAudio(threads, { ...audio, linkedSender }),
      ],
      { concurrency: "unbounded" },
    );
    assert.deepEqual(
      results.map(({ status }) => status),
      ["sent", "sent", "sent"],
    );
    assert.deepEqual(yield* said, [jocaAudioMessageId(jobId)]);

    yield* threads.dispatch({
      type: "thread.delete",
      commandId: CommandId.make("delete"),
      threadId,
    });
    assert.equal((yield* postJocaAudio(threads, audio)).status, "gone");
  }).pipe(Effect.provide(layerTest)),
);

it.effect("waits for the agent's work, unless the person chose to interrupt it", () =>
  Effect.gen(function* () {
    const { threads, audio } = yield* setup;
    const modes: Array<string | undefined> = [];
    const watched = {
      ...threads,
      sendToThread: (input: Parameters<typeof threads.sendToThread>[0]) => {
        modes.push(input.mode);
        return threads.sendToThread(input);
      },
    };
    yield* postJocaAudio(watched, audio);
    yield* postJocaAudio(watched, {
      ...audio,
      jobId: "00000000-0000-4000-8000-000000000002",
      steer: true,
    });
    assert.deepEqual(modes, ["queue", "auto"]);
  }).pipe(Effect.provide(layerTest)),
);

it.effect("goes in after a refusal, once, when the person tries again", () =>
  Effect.gen(function* () {
    const { threads, threadId, said, audio } = yield* setup;
    const set = (type: "thread.archive" | "thread.unarchive") =>
      threads.dispatch({ type, commandId: CommandId.make(type), threadId });
    yield* set("thread.archive");
    assert.equal((yield* postJocaAudio(threads, audio)).status, "refused");
    yield* set("thread.unarchive");
    const chosen = { ...audio, runtimeMode: "approval-required", interactionMode: "plan" } as const;
    assert.equal((yield* postJocaAudio(threads, chosen)).status, "sent");
    const chat = yield* threads.getThreadShell(threadId);
    assert.equal(chat?.runtimeMode, "approval-required");
    assert.equal(chat?.interactionMode, "plan");
    assert.equal((yield* postJocaAudio(threads, audio)).status, "sent");
    assert.lengthOf(yield* said, 1);
  }).pipe(Effect.provide(layerTest)),
);

it.live("a mode the agent can't change while it works waits for it, and then goes in", () => {
  const turns: Array<ScriptedStartedTurn> = [];
  return Effect.gen(function* () {
    const { threads, threadId, said, audio } = yield* setup;
    const until = (done: (chat: { readonly activeRunId: unknown }) => boolean) =>
      Stream.concat(Stream.succeed(undefined), threads.streamDomainEvents).pipe(
        Stream.mapEffect(() => threads.getThreadShell(threadId)),
        Stream.filter((chat) => chat !== null && done(chat)),
        Stream.runHead,
      );
    const running = yield* Effect.forkScoped(
      threads.streamDomainEvents.pipe(
        Stream.filter(
          (event) => event.type === "provider-turn.updated" && event.payload.status === "running",
        ),
        Stream.runHead,
      ),
    );
    yield* Effect.yieldNow;
    yield* threads.sendToThread({
      projectId: (yield* threads.getThreadShell(threadId))!.projectId,
      threadId,
      commandId: CommandId.make("work"),
      messageId: MessageId.make("work"),
      text: "Trabalha",
      attachments: [],
      mode: "queue",
      createdBy: "user",
      creationSource: "web",
    });
    yield* Fiber.join(running);
    const chosen = { ...audio, runtimeMode: "approval-required" } as const;
    assert.equal((yield* postJocaAudio(threads, chosen)).status, "busy");
    assert.equal((yield* postJocaAudio(threads, chosen)).status, "busy");
    assert.deepEqual(yield* said, []);

    const { events, turn } = turns[0]!;
    const [providerTurn] = (yield* threads.getThreadProjection(threadId)).providerTurns;
    const { driver } = turn.providerThread;
    yield* Queue.offerAll(events, [
      {
        type: "provider_turn.updated",
        driver,
        providerTurn: {
          ...providerTurn!,
          status: "completed",
          completedAt: yield* DateTime.now,
        },
      },
      {
        type: "turn.terminal",
        driver,
        providerThreadId: providerTurn!.providerThreadId,
        providerTurnId: providerTurn!.id,
        runOrdinal: turn.runOrdinal,
        status: "completed",
        failure: null,
        threadDisposition: "reusable",
      },
    ]);
    yield* until(({ activeRunId }) => activeRunId === null);
    assert.equal((yield* postJocaAudio(threads, chosen)).status, "sent");
    assert.equal((yield* threads.getThreadShell(threadId))?.runtimeMode, "approval-required");
    assert.lengthOf(yield* said, 1);
  }).pipe(
    Effect.scoped,
    Effect.provide(
      Gestao.layer.pipe(
        Layer.provideMerge(
          bancada({ turns, runEffectWorker: true, capabilities: ClaudeProviderCapabilities }),
        ),
      ),
    ),
  );
});

it.effect("an audio with no time to compare never gives the chat more permissions", () =>
  Effect.gen(function* () {
    const { threads, threadId, said, audio } = yield* setup;
    yield* threads.dispatch({
      type: "thread.runtime-mode.set",
      commandId: CommandId.make("runtime"),
      threadId,
      runtimeMode: "approval-required",
    });
    yield* threads.dispatch({
      type: "thread.interaction-mode.set",
      commandId: CommandId.make("plan"),
      threadId,
      interactionMode: "plan",
    });
    const wider = { ...audio, runtimeMode: "full-access", interactionMode: "default" } as const;
    assert.equal((yield* postJocaAudio(threads, wider)).status, "sent");
    const chat = yield* threads.getThreadShell(threadId);
    assert.equal(chat?.runtimeMode, "approval-required");
    assert.equal(chat?.interactionMode, "plan");
    assert.lengthOf(yield* said, 1);
  }).pipe(Effect.provide(layerTest)),
);

it.live("a late audio does not undo the mode the person chose after saying it", () =>
  Effect.gen(function* () {
    const { threads, threadId, audio } = yield* setup;
    const saidAt = DateTime.toEpochMillis(yield* DateTime.now) - 1;
    const mode = Effect.map(threads.getThreadShell(threadId), (chat) => chat?.runtimeMode);
    const other = { ...audio, jobId: "00000000-0000-4000-8000-000000000002" };
    yield* postJocaAudio(threads, { ...other, saidAt, runtimeMode: "approval-required" });
    assert.equal(yield* mode, "approval-required");
    yield* postJocaAudio(threads, { ...audio, saidAt, runtimeMode: "auto-accept-edits" });
    assert.equal(yield* mode, "auto-accept-edits");
    yield* threads.dispatch({
      type: "thread.runtime-mode.set",
      commandId: CommandId.make("person"),
      threadId,
      runtimeMode: "approval-required",
    });
    const late = { ...audio, jobId: "00000000-0000-4000-8000-000000000003", saidAt };
    assert.equal(
      (yield* postJocaAudio(threads, { ...late, runtimeMode: "full-access" })).status,
      "sent",
    );
    assert.equal(yield* mode, "approval-required");
  }).pipe(Effect.provide(layerTest)),
);

it.effect("an audio said before everything stopped waits for the resume; one said after goes", () =>
  Effect.gen(function* () {
    const { threads, threadId, said, audio } = yield* setup;
    const sql = Option.some(yield* SqlClient.SqlClient);
    const parou = Date.parse("2026-12-24T10:00:00.000Z");
    const { ligar } = yield* pararTudoDeTeste("owner", [threadId], "2026-12-24T10:00:00.000Z");
    const antes = { ...audio, saidAt: parou - 1000 };
    assert.deepEqual(yield* postJocaAudio(threads, antes, sql), { status: "busy" });
    assert.lengthOf(yield* said, 0);

    const depois = { ...audio, jobId: "00000000-0000-4000-8000-000000000002" };
    const dito = yield* postJocaAudio(threads, { ...depois, saidAt: parou + 1000 }, sql);
    assert.equal(dito.status, "sent");
    assert.lengthOf(yield* said, 1);

    yield* ligar;
    assert.equal((yield* postJocaAudio(threads, antes, sql)).status, "sent");
    assert.lengthOf(yield* said, 2);
  }).pipe(Effect.scoped, Effect.provide(layerTest)),
);

it.effect("with the database unreadable an assistant's audio waits and tries again", () =>
  Effect.gen(function* () {
    const { threads, threadId, said, audio } = yield* setup;
    const sql = yield* SqlClient.SqlClient;
    yield* pararTudoDeTeste("owner", [threadId]);
    yield* sql`ALTER TABLE assistants_control RENAME TO ilegivel`;
    assert.deepEqual(yield* postJocaAudio(threads, audio, Option.some(sql)), { status: "busy" });
    assert.lengthOf(yield* said, 0);
  }).pipe(Effect.scoped, Effect.provide(layerTest)),
);
