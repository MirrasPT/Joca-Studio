import {
  AssistantId,
  JocaAssistant,
  JocaAssistantCreateInput,
  type JocaAssistantsError,
  JocaAssistantPatch,
  type JocaOfficeError,
  OrchestratorMcpFailure,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SecureRandom from "effect/crypto/SecureRandom";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as McpInvocationContext from "../../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../../mcp/McpToolAccess.ts";
import * as ThreadManagementService from "../../orchestration-v2/ThreadManagementService.ts";
import { JocaMemoria } from "../assistente/memoria/JocaMemoria.ts";
import { eChatDoDono, soEmChatsDoDono } from "../assistente/rotinas/ferramenta.ts";
import { INSTRUCOES } from "./criar.ts";
import { JocaAssistentesGestao } from "./gestao.ts";
import { JocaAssistentes } from "./JocaAssistentes.ts";

const shared = {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
  ],
};

const Shown = Schema.Struct({
  id: JocaAssistant.fields.id,
  name: JocaAssistant.fields.name,
  state: JocaAssistant.fields.state,
  image: JocaAssistant.fields.image,
  modelSelection: JocaAssistant.fields.modelSelection,
  proactivity: JocaAssistant.fields.proactivity,
  mainThreadId: JocaAssistant.fields.mainThreadId,
});
const Instructions = Schema.Struct({
  text: Schema.String,
  revision: Schema.NullOr(Schema.String),
});

const ReadTool = Tool.make("joca_assistants_read", {
  ...shared,
  description:
    "The user's assistants on this machine. With `assistantId`, only that one and its instructions.",
  parameters: Schema.Struct({ assistantId: Schema.optionalKey(AssistantId) }),
  success: Schema.Struct({
    assistants: Schema.Array(Shown),
    instructions: Schema.optionalKey(Instructions),
  }),
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, soEmChatsDoDono);

const SaveTool = Tool.make("joca_assistant_save", {
  ...shared,
  description:
    "Create an assistant on this machine, or change one with `assistantId`. Only when the user asks. A new one needs `name` and `instructions`: what it does and how, in the user's language. Omitted fields stay; null goes back to the app's default. New instructions replace the whole text: read it first and pass its `instructionsRevision`. Skills, voice and deleting are the user's, in Settings.",
  parameters: Schema.Struct({
    assistantId: Schema.optionalKey(AssistantId),
    name: JocaAssistantPatch.fields.name,
    instructions: Schema.optionalKey(JocaAssistantCreateInput.fields.instructions),
    instructionsRevision: Schema.optionalKey(Schema.NullOr(Schema.String)),
    icon: Schema.optionalKey(
      Schema.NullOr(Schema.String.check(Schema.isMaxLength(80))).annotate({
        description: "A Lucide icon name, like calendar-days.",
      }),
    ),
    modelSelection: JocaAssistantPatch.fields.modelSelection,
    proactivity: JocaAssistantPatch.fields.proactivity,
  }),
  success: Schema.Struct({ created: Schema.Boolean, assistant: Shown }),
})
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, soEmChatsDoDono);

export const toolkit = Toolkit.make(ReadTool, SaveTool);

const invalid = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });
const refused = (error: JocaAssistantsError | JocaOfficeError) =>
  new OrchestratorMcpFailure({
    code:
      error.reason === "io" || error.reason === "unavailable"
        ? "orchestration_error"
        : "invalid_request",
    message: error.message,
  });

const ownersChat = McpInvocationContext.McpInvocationContext.pipe(
  Effect.filterOrFail(
    eChatDoDono,
    () =>
      new OrchestratorMcpFailure({
        code: "capability_denied",
        message: "Assistants are read and changed only from the owner's own chats.",
      }),
  ),
);

const shown = (assistant: JocaAssistant): typeof Shown.Type => ({
  id: assistant.id,
  name: assistant.name,
  state: assistant.state,
  image: assistant.image,
  modelSelection: assistant.modelSelection,
  proactivity: assistant.proactivity,
  mainThreadId: assistant.mainThreadId,
});
const sameName = (one: string, other: string) =>
  one.trim().toLowerCase() === other.trim().toLowerCase();

export const handlersLayer = McpToolAccess.toLayer(
  toolkit,
  Effect.gen(function* () {
    const assistentes = yield* JocaAssistentes;
    const gestao = yield* JocaAssistentesGestao;
    const memoria = yield* JocaMemoria;
    const random = yield* SecureRandom.SecureRandom;

    return {
      joca_assistants_read: McpToolAccess.reads(({ assistantId }) =>
        Effect.gen(function* () {
          yield* ownersChat;
          if (assistantId === undefined) {
            return { assistants: (yield* assistentes.listar).map(shown) };
          }
          const assistant = yield* assistentes.obter(assistantId);
          const { files } = yield* memoria.lerEscritorio(assistantId);
          const file = files.find(({ name }) => name === INSTRUCOES);
          return {
            assistants: [shown(assistant)],
            instructions: { text: file?.content ?? "", revision: file?.revision ?? null },
          };
        }).pipe(
          Effect.catchTags({
            JocaAssistantsError: (error) => Effect.fail(refused(error)),
            JocaOfficeError: (error) => Effect.fail(refused(error)),
          }),
        ),
      ),
      joca_assistant_save: McpToolAccess.writesEnvironment((input) =>
        Effect.gen(function* () {
          yield* ownersChat;
          const { assistantId, name, instructions, instructionsRevision, icon } = input;
          const image = icon === undefined || icon === null ? null : { icon };
          const choices = {
            ...(input.modelSelection === undefined ? {} : { modelSelection: input.modelSelection }),
            ...(input.proactivity === undefined ? {} : { proactivity: input.proactivity }),
          };
          const others = yield* assistentes.listar;
          const taken =
            name === undefined
              ? undefined
              : others.find((other) => other.id !== assistantId && sameName(other.name, name));
          if (taken !== undefined) {
            return yield* invalid(
              `There is already an assistant named "${taken.name}" (${taken.id}). Pass its assistantId to change it, or choose another name.`,
            );
          }
          if (assistantId === undefined) {
            if (name === undefined || instructions === undefined || instructions.trim() === "") {
              return yield* invalid("A new assistant needs a name and instructions.");
            }
            const criado = yield* gestao.criar({
              requestId: AssistantId.make(
                yield* random
                  .uuidV4()
                  .pipe(Effect.mapError(() => invalid("This machine could not make an id."))),
              ),
              name,
              instructions,
              image,
              modelSelection: input.modelSelection ?? null,
            });
            const assistant =
              input.proactivity === undefined
                ? criado
                : yield* gestao.atualizar(criado.id, criado.revision, {
                    proactivity: input.proactivity,
                  });
            return { created: true, assistant: shown(assistant) };
          }
          let assistant = yield* assistentes.obter(assistantId);
          if (instructions !== undefined) {
            if (instructions.trim() === "") {
              return yield* invalid("An assistant needs instructions.");
            }
            if (instructionsRevision === undefined) {
              return yield* invalid(
                "Read the instructions with joca_assistants_read and pass their revision as `instructionsRevision`.",
              );
            }
            yield* memoria.gravarEscritorio({
              assistantId,
              name: INSTRUCOES,
              content: instructions,
              ...(instructionsRevision === null ? {} : { readRevision: instructionsRevision }),
            });
          }
          const patch = { ...choices, ...(name === undefined ? {} : { name }) };
          if (Object.keys(patch).length > 0) {
            assistant = yield* gestao.atualizar(assistantId, assistant.revision, patch);
          }
          if (icon !== undefined) assistant = yield* gestao.definirImagem(assistantId, image);
          return { created: false, assistant: shown(assistant) };
        }).pipe(
          Effect.catchTags({
            JocaAssistantsError: (error) => Effect.fail(refused(error)),
            JocaOfficeError: (error) => Effect.fail(refused(error)),
          }),
        ),
      ),
    };
  }),
);
