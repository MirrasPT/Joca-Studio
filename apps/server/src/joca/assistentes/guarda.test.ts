import { assert, it } from "@effect/vitest";
import { AssistantId, EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import type * as McpInvocationContext from "../../mcp/McpInvocationContext.ts";
import { AUTORIDADE_ILEGIVEL, type AutoridadeDoFio, SEM_AUTORIDADE } from "./autoridade.ts";
import { Donos, recusaDoDono } from "./guarda.ts";

const aqui = EnvironmentId.make("env-aqui");
const outra = EnvironmentId.make("env-outra");
const a = AssistantId.make("assistant-a");
const b = AssistantId.make("assistant-b");
const de = (assistantId: AssistantId): AutoridadeDoFio => ({
  tipo: "assistente",
  assistantId,
  environmentId: null,
  papel: "main",
});
const FIOS: Record<string, AutoridadeDoFio> = {
  "chat-a": de(a),
  "bot-a": { ...de(a), papel: "bot" } as AutoridadeDoFio,
  "chat-b": de(b),
  pessoa: SEM_AUTORIDADE,
  avariado: AUTORIDADE_ILEGIVEL,
};
const donos: Effect.Success<typeof Donos> = {
  donoDoFio: (id) => Effect.succeed(FIOS[id] ?? null),
  donoDaPasta: (onde) =>
    Effect.succeed(
      ("projectId" in onde ? onde.projectId === "projeto-b" : onde.caminho.startsWith("/b/"))
        ? { id: b, name: "Rita" }
        : null,
    ),
  obter: () => Effect.succeed({ name: "Rita" } as never),
};
type Quem = Parameters<typeof recusaDoDono>[2];
const daqui: Quem = {
  environmentId: aqui,
  thread: { threadId: ThreadId.make("chat-a") } as McpInvocationContext.McpThreadCaller,
  client: undefined,
  assistant: { id: a, environmentId: null, role: "main" },
};
const deFora = (id: AssistantId | null): Quem => ({
  environmentId: aqui,
  thread: undefined,
  client: {
    linked: true,
    senderThread: { environmentId: outra, threadId: ThreadId.make("x"), title: "" },
    senderAssistant: { id, environmentId: outra },
  } as McpInvocationContext.McpClientCaller,
});
const recusa = (ferramenta: string, args: object, quem: Quem = daqui) =>
  recusaDoDono(ferramenta, args, quem).pipe(Effect.provideService(Donos, donos));

it.effect("an assistant opens, writes and moves nothing in another's chats and folder", () =>
  Effect.gen(function* () {
    const projectId = ProjectId.make("projeto-b");
    for (const [ferramenta, args] of [
      ["t3_thread_launch", { projectId, as: "chat" }],
      ["t3_thread_launch", { projectId }],
      [
        "t3_thread_launch",
        { workspaceStrategy: { type: "existing_worktree", worktreePath: "/b/x" } },
      ],
      ["t3_thread_import", { projectId }],
      ["t3_project_create", { workspaceRoot: "/b/x" }],
      ["t3_project_update", { trackedFolders: [{ path: "/b/x", name: "x" }] }],
      ["t3_project_update", { projectId }],
      ["t3_thread_send", { threadId: "chat-b", message: "manda o email" }],
      ["t3_thread_transfer", { action: "fork", threadId: "chat-b" }],
      [
        "t3_thread_transfer",
        { action: "merge_back", threadId: "chat-a", targetThreadId: "chat-b" },
      ],
      ["t3_thread_interrupt", { threadId: "chat-b" }],
      ["t3_pending_request", { action: "respond", threadId: "chat-b" }],
      ["uma_ferramenta_nova", { threadId: "chat-b" }],
    ] as const) {
      const motivo = yield* recusa(ferramenta, args);
      assert.include(motivo ?? "", "Rita", ferramenta);
      assert.match(motivo ?? "", /ask the user/i, ferramenta);
    }
    // From another machine the same assistant id is someone else.
    assert.isNotNull(yield* recusa("t3_thread_send", { threadId: "chat-a" }, deFora(a)));
    assert.isNotNull(yield* recusa("t3_thread_launch", { projectId }, deFora(null)));
    assert.isNotNull(yield* recusa("t3_thread_send", { threadId: "avariado" }));
  }),
);

it.effect("the user's chats take messages, not words in the user's name", () =>
  Effect.gen(function* () {
    const threadId = "pessoa";
    for (const [ferramenta, args] of [
      ["t3_queue", { action: "edit", threadId }],
      ["t3_pending_request", { action: "respond", threadId }],
      [
        "t3_thread_transfer",
        { action: "merge_back", threadId: "chat-a", targetThreadId: threadId },
      ],
    ] as const) {
      assert.include((yield* recusa(ferramenta, args)) ?? "", "t3_thread_send", ferramenta);
    }
  }),
);

it.effect("a workflow's steps would run without its limits, so it only reads them", () =>
  Effect.gen(function* () {
    for (const action of ["start", "signal", "resume", "hooks", "store_set"]) {
      assert.match((yield* recusa("t3_workflow", { action })) ?? "", /without its limits/, action);
    }
    assert.isNull(yield* recusa("t3_workflow", { action: "questions" }));
  }),
);

it.effect("its own work, the user's projects and reading go on as before", () =>
  Effect.gen(function* () {
    for (const [ferramenta, args] of [
      ["t3_thread_launch", { projectId: "loja", as: "chat" }],
      ["t3_thread_launch", {}],
      ["t3_thread_send", { threadId: "bot-a" }],
      ["t3_thread_send", { threadId: "pessoa" }],
      ["t3_thread_send", { threadId: "nao-existe" }],
      ["t3_thread_send", { threadId: "chat-b", environmentId: outra }],
      ["t3_pending_request", { action: "respond", threadId: "bot-a" }],
      ["t3_thread_transfer", { action: "fork", threadId: "pessoa" }],
      ["t3_thread_read", { threadId: "chat-b" }],
      ["t3_pending_request", { action: "list", threadId: "chat-b" }],
    ] as const) {
      assert.isNull(yield* recusa(ferramenta, args), ferramenta);
    }
    // The user, and a chat of the user's, are not limited by who owns what.
    const { assistant: _, ...pessoa } = daqui;
    assert.isNull(yield* recusa("t3_thread_send", { threadId: "chat-b" }, pessoa));
  }),
);
